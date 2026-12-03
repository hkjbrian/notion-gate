// Notion REST API 얇은 클라이언트(내장 fetch 위). @notionhq/client는 쓰지 않는다:
// 큐·재시도·마스킹을 직접 통제하기 위해서다.
import { GateError } from '../errors.js';
import { createLogger, type Logger } from '../util/log.js';
import { redact } from '../util/redact.js';
import { RateQueue } from './queue.js';
import { backoffMs, DEFAULT_RETRY, isRetryableStatus, isWrite, parseRetryAfter, type RetryPolicy } from './retry.js';

/** 단일 상수. 2026-12-01로 올리는 판단은 docs/spike.md ① 참고. */
export const NOTION_VERSION = '2026-03-11';
export const NOTION_BASE_URL = 'https://api.notion.com';

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export type Position = { type: 'end' } | { type: 'start' } | { type: 'after_block'; after_block: { id: string } };

export interface Me {
  botId: string;
  workspaceId?: string;
  workspaceName?: string;
  ownerType?: string;
}

export interface NotionClient {
  me(): Promise<Me>;
  search(body: Json): Promise<Json>;
  getPage(id: string): Promise<Json>;
  getPageMarkdown(id: string): Promise<Json>;
  getBlockChildren(id: string, cursor?: string): Promise<Json>;
  retrieveDatabase(id: string): Promise<Json>;
  retrieveDataSource(id: string): Promise<Json>;
  queryDataSource(id: string, body: Json): Promise<Json>;
  createPage(body: Json): Promise<Json>;
  appendChildren(id: string, children: Json[], position?: Position): Promise<Json>;
  updatePage(id: string, body: Json): Promise<Json>;
}

export interface HttpClientOptions {
  token: string;
  fetch?: FetchLike;
  baseUrl?: string;
  queue?: RateQueue;
  retry?: RetryPolicy;
  logger?: Logger;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
}

interface NotionErrorBody {
  code?: string;
  message?: string;
}

export class HttpNotionClient implements NotionClient {
  private readonly fetch: FetchLike;
  private readonly baseUrl: string;
  private readonly queue: RateQueue;
  private readonly retry: RetryPolicy;
  private readonly logger: Logger;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly now: () => number;

  constructor(private readonly o: HttpClientOptions) {
    this.fetch = o.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.baseUrl = o.baseUrl ?? NOTION_BASE_URL;
    this.queue = o.queue ?? new RateQueue();
    this.retry = o.retry ?? DEFAULT_RETRY;
    this.logger = o.logger ?? createLogger();
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.random = o.random ?? Math.random;
    this.now = o.now ?? Date.now;
  }

  async request(method: string, path: string, opts: { query?: Record<string, string>; body?: unknown; readOnly?: boolean } = {}): Promise<Json> {
    const url = new URL(path, this.baseUrl);
    for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.o.token}`,
      'Notion-Version': NOTION_VERSION,
      Accept: 'application/json',
    };
    let body: string | undefined;
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    // search·query는 POST지만 읽기다(readOnly). 그 외 GET이 아닌 메서드는 전부 쓰기로 보고 재시도하지 않는다.
    const write = !opts.readOnly && isWrite(method);

    for (let attempt = 0; ; attempt++) {
      const t0 = this.now();
      let res: Awaited<ReturnType<FetchLike>>;
      try {
        res = await this.queue.run(() => this.fetch(url.toString(), { method, headers, body }));
      } catch (e) {
        // 헤더(토큰)는 로그에 남기지 않는다. 메서드·경로만.
        this.logger.warn(`${method} ${url.pathname} network error: ${(e as Error).message}`);
        if (write) {
          throw new GateError(
            'WRITE_UNCERTAIN',
            `쓰기 요청이 네트워크 오류로 끝났다. 반영됐는지 알 수 없다. 자동 재시도하지 않는다 — 대상을 다시 읽어 확인한 뒤 필요하면 직접 다시 시도한다.`,
          );
        }
        if (attempt < this.retry.maxRetries) {
          await this.sleep(backoffMs(attempt, this.retry, this.random));
          continue;
        }
        throw new GateError('NETWORK_ERROR', `Notion에 연결하지 못했다: ${(e as Error).message}`);
      }
      const text = await res.text();
      this.logger.debug(`${method} ${url.pathname} -> ${res.status} (${this.now() - t0}ms)`);
      if (res.status >= 200 && res.status < 300) {
        return text ? (JSON.parse(text) as Json) : {};
      }
      let err: NotionErrorBody = {};
      try {
        err = JSON.parse(text) as NotionErrorBody;
      } catch {
        err = {};
      }
      const retryAfterMs = parseRetryAfter(res.headers.get('retry-after'), this.now());
      const isRate = res.status === 429;

      if (write) {
        if (isRate) {
          throw new GateError(
            'RATE_LIMITED',
            `속도 제한(429). 쓰기는 자동 재시도하지 않는다.${retryAfterMs !== undefined ? ` ${Math.ceil(retryAfterMs / 1000)}초 뒤` : ' 잠시 뒤'} 다시 시도한다.`,
            { retry_after_ms: retryAfterMs },
          );
        }
        if (res.status >= 500) {
          throw new GateError(
            'WRITE_UNCERTAIN',
            `쓰기 요청이 ${res.status}${err.code ? ` ${err.code}` : ''}로 끝났다. 반영됐는지 알 수 없다. 자동 재시도하지 않는다 — 대상을 다시 읽어 확인한다.`,
          );
        }
        throw this.toNotionError(res.status, err);
      }

      if (isRetryableStatus(res.status) && attempt < this.retry.maxRetries) {
        const wait = retryAfterMs ?? backoffMs(attempt, this.retry, this.random);
        if (wait > this.retry.maxWaitMs) {
          throw new GateError('RATE_LIMITED', `Notion이 ${Math.ceil(wait / 1000)}초 대기를 요구한다. 나중에 다시 시도한다.`, {
            retry_after_ms: wait,
          });
        }
        this.logger.info(`${method} ${url.pathname} ${res.status}, ${wait}ms 뒤 재시도(${attempt + 1}/${this.retry.maxRetries})`);
        await this.sleep(wait);
        continue;
      }
      if (isRate || res.status === 529) {
        throw new GateError('RATE_LIMITED', `속도 제한(${res.status})이 재시도 후에도 풀리지 않았다.`, { retry_after_ms: retryAfterMs });
      }
      throw this.toNotionError(res.status, err);
    }
  }

  private toNotionError(status: number, err: NotionErrorBody): GateError {
    const code = (err.code ?? 'unknown').replace(/[^a-z0-9_]/gi, '_');
    return new GateError(`NOTION_${status}_${code}`, redact(err.message ?? `HTTP ${status}`), { status, notion_code: err.code });
  }

  async me(): Promise<Me> {
    const r = await this.request('GET', '/v1/users/me');
    // 경로는 문서 스키마 기준(bot.workspace_id, bot.workspace_name, bot.owner.type). 실호출로는 확인 못 함 — docs/spike.md ②.
    return {
      botId: String(r.id ?? ''),
      workspaceId: typeof r.bot?.workspace_id === 'string' ? r.bot.workspace_id : undefined,
      workspaceName: typeof r.bot?.workspace_name === 'string' ? r.bot.workspace_name : undefined,
      ownerType: typeof r.bot?.owner?.type === 'string' ? r.bot.owner.type : undefined,
    };
  }
  search(body: Json) {
    return this.request('POST', '/v1/search', { body, readOnly: true });
  }
  getPage(id: string) {
    return this.request('GET', `/v1/pages/${encodeURIComponent(id)}`);
  }
  getPageMarkdown(id: string) {
    // markdown_version=v2를 명시한다. 2026-03-11에서 v2 명시 요청 가능 여부는 문서 enum으로만 확인 — 실호출 확인 못 함.
    return this.request('GET', `/v1/pages/${encodeURIComponent(id)}/markdown`, { query: { markdown_version: 'v2' } });
  }
  getBlockChildren(id: string, cursor?: string) {
    const query: Record<string, string> = { page_size: '100' };
    if (cursor) query.start_cursor = cursor;
    return this.request('GET', `/v1/blocks/${encodeURIComponent(id)}/children`, { query });
  }
  retrieveDatabase(id: string) {
    return this.request('GET', `/v1/databases/${encodeURIComponent(id)}`);
  }
  retrieveDataSource(id: string) {
    return this.request('GET', `/v1/data_sources/${encodeURIComponent(id)}`);
  }
  queryDataSource(id: string, body: Json) {
    return this.request('POST', `/v1/data_sources/${encodeURIComponent(id)}/query`, { body, readOnly: true });
  }
  createPage(body: Json) {
    return this.request('POST', '/v1/pages', { body });
  }
  appendChildren(id: string, children: Json[], position?: Position) {
    const body: Json = { children };
    if (position) body.position = position;
    return this.request('PATCH', `/v1/blocks/${encodeURIComponent(id)}/children`, { body });
  }
  updatePage(id: string, body: Json) {
    return this.request('PATCH', `/v1/pages/${encodeURIComponent(id)}`, { body });
  }

}
