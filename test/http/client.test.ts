import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockAgent, fetch as undiciFetch } from 'undici';
import { HttpNotionClient, NOTION_VERSION, type FetchLike } from '../../src/notion/client.js';
import { RateQueue } from '../../src/notion/queue.js';
import { createLogger } from '../../src/util/log.js';
import { GateError } from '../../src/errors.js';
import { FAKE_TOKEN, PAGE_1, WS_A } from '../fixtures/fake.js';

const ORIGIN = 'https://api.notion.com';
let agent: MockAgent;
let logs: string[];
let sleeps: number[];

function client(extra: Partial<ConstructorParameters<typeof HttpNotionClient>[0]> = {}) {
  // undici 패키지의 fetch에 MockAgent를 dispatcher로 물린다(Node 내장 fetch의 undici 버전과 무관하게 동작).
  const f: FetchLike = (url, init) => undiciFetch(url, { ...init, dispatcher: agent }) as never;
  return new HttpNotionClient({
    token: FAKE_TOKEN,
    fetch: f,
    queue: new RateQueue(0),
    logger: createLogger((s) => logs.push(s), 'debug'),
    sleep: async (ms) => void sleeps.push(ms),
    random: () => 0.5,
    ...extra,
  });
}

beforeEach(() => {
  agent = new MockAgent();
  agent.disableNetConnect();
  logs = [];
  sleeps = [];
});
afterEach(async () => {
  await agent.close();
});

describe('HttpNotionClient', () => {
  it('sends auth and version headers, parses /users/me', async () => {
    agent
      .get(ORIGIN)
      .intercept({
        path: '/v1/users/me',
        method: 'GET',
        headers: { authorization: `Bearer ${FAKE_TOKEN}`, 'notion-version': NOTION_VERSION },
      })
      .reply(200, { object: 'user', id: 'bot-1', type: 'bot', bot: { owner: { type: 'workspace', workspace: true }, workspace_id: WS_A, workspace_name: 'Test WS' } });
    const me = await client().me();
    expect(me).toEqual({ botId: 'bot-1', workspaceId: WS_A, workspaceName: 'Test WS', ownerType: 'workspace' });
    expect(NOTION_VERSION).toBe('2026-03-11');
  });

  it('GET retries 429 honoring Retry-After seconds', async () => {
    const pool = agent.get(ORIGIN);
    pool.intercept({ path: `/v1/pages/${PAGE_1}`, method: 'GET' }).reply(429, { code: 'rate_limited', message: 'slow' }, { headers: { 'retry-after': '2' } });
    pool.intercept({ path: `/v1/pages/${PAGE_1}`, method: 'GET' }).reply(200, { id: PAGE_1 });
    const r = await client().getPage(PAGE_1);
    expect(r.id).toBe(PAGE_1);
    expect(sleeps).toEqual([2000]);
  });

  it('GET retries 529 with exponential backoff', async () => {
    const pool = agent.get(ORIGIN);
    pool.intercept({ path: `/v1/pages/${PAGE_1}`, method: 'GET' }).reply(529, { code: 'service_overload' });
    pool.intercept({ path: `/v1/pages/${PAGE_1}`, method: 'GET' }).reply(529, { code: 'service_overload' });
    pool.intercept({ path: `/v1/pages/${PAGE_1}`, method: 'GET' }).reply(200, { id: PAGE_1 });
    await client().getPage(PAGE_1);
    expect(sleeps).toEqual([375, 750]); // base 500 → cap/2 + 0.5*cap/2
  });

  it('gives up after max retries with RATE_LIMITED', async () => {
    const pool = agent.get(ORIGIN);
    for (let i = 0; i < 4; i++) pool.intercept({ path: `/v1/pages/${PAGE_1}`, method: 'GET' }).reply(429, { code: 'rate_limited' });
    await expect(client().getPage(PAGE_1)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(sleeps).toHaveLength(3);
  });

  it('does not wait when Retry-After exceeds the cap', async () => {
    agent.get(ORIGIN).intercept({ path: `/v1/pages/${PAGE_1}`, method: 'GET' }).reply(429, {}, { headers: { 'retry-after': '600' } });
    await expect(client().getPage(PAGE_1)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(sleeps).toEqual([]);
  });

  it('search (read-only POST) is retried', async () => {
    const pool = agent.get(ORIGIN);
    pool.intercept({ path: '/v1/search', method: 'POST' }).reply(503, {});
    pool.intercept({ path: '/v1/search', method: 'POST' }).reply(200, { results: [] });
    await expect(client().search({ query: '' })).resolves.toEqual({ results: [] });
  });

  it('write POST is NOT retried on 429', async () => {
    const pool = agent.get(ORIGIN);
    pool.intercept({ path: '/v1/pages', method: 'POST' }).reply(429, { code: 'rate_limited' }, { headers: { 'retry-after': '1' } });
    await expect(client().createPage({})).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(sleeps).toEqual([]);
    // 두 번째 요청이 갔다면 MockAgent가 미등록 요청으로 실패했을 것이다. pending 없음 확인.
    expect(agent.pendingInterceptors()).toHaveLength(0);
  });

  it('write PATCH on 5xx → WRITE_UNCERTAIN, no retry', async () => {
    agent.get(ORIGIN).intercept({ path: `/v1/pages/${PAGE_1}`, method: 'PATCH' }).reply(502, {});
    await expect(client().updatePage(PAGE_1, {})).rejects.toMatchObject({ code: 'WRITE_UNCERTAIN' });
    expect(sleeps).toEqual([]);
  });

  it('write network error → WRITE_UNCERTAIN, no retry', async () => {
    agent.get(ORIGIN).intercept({ path: `/v1/blocks/${PAGE_1}/children`, method: 'PATCH' }).replyWithError(new Error('socket hang up'));
    await expect(client().appendChildren(PAGE_1, [])).rejects.toMatchObject({ code: 'WRITE_UNCERTAIN' });
    expect(sleeps).toEqual([]);
  });

  it('4xx → NOTION_<status>_<code> with masked message', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/v1/pages', method: 'POST' })
      .reply(403, { object: 'error', code: 'restricted_resource', message: `token ${FAKE_TOKEN} lacks insert` });
    const e = (await client().createPage({}).catch((x) => x)) as GateError;
    expect(e.code).toBe('NOTION_403_restricted_resource');
    expect(e.message).not.toContain(FAKE_TOKEN);
  });

  it('never logs the Authorization header or token', async () => {
    agent.get(ORIGIN).intercept({ path: `/v1/pages/${PAGE_1}`, method: 'GET' }).reply(200, { id: PAGE_1 });
    await client().getPage(PAGE_1);
    expect(logs.join('')).not.toContain(FAKE_TOKEN);
    expect(logs.join('').toLowerCase()).not.toContain('authorization');
    expect(logs.join('')).toContain(`GET /v1/pages/${PAGE_1} -> 200`);
  });

  it('markdown request asks for v2 explicitly', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: `/v1/pages/${PAGE_1}/markdown?markdown_version=v2`, method: 'GET' })
      .reply(200, { object: 'page_markdown', markdown: '# hi', truncated: false, unknown_block_ids: [] });
    await expect(client().getPageMarkdown(PAGE_1)).resolves.toMatchObject({ markdown: '# hi' });
  });

  it('append sends position object', async () => {
    let seen: any;
    agent
      .get(ORIGIN)
      .intercept({ path: `/v1/blocks/${PAGE_1}/children`, method: 'PATCH', body: (b) => ((seen = JSON.parse(b)), true) })
      .reply(200, { results: [] });
    await client().appendChildren(PAGE_1, [{ type: 'paragraph' }], { type: 'start' });
    expect(seen).toEqual({ children: [{ type: 'paragraph' }], position: { type: 'start' } });
  });
});

describe('RateQueue', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('spaces request starts ~334ms apart (≈3 rps)', async () => {
    const q = new RateQueue();
    const starts: number[] = [];
    const t0 = Date.now();
    const jobs = [0, 1, 2, 3].map(() => q.run(async () => void starts.push(Date.now() - t0)));
    await vi.advanceTimersByTimeAsync(2000);
    await Promise.all(jobs);
    expect(starts).toEqual([0, 334, 668, 1002]);
  });

  it('a failing job does not block the next', async () => {
    const q = new RateQueue(10);
    const a = q.run(async () => {
      throw new Error('x');
    });
    const aDone = expect(a).rejects.toThrow('x');
    const b = q.run(async () => 'ok');
    await vi.advanceTimersByTimeAsync(100);
    await aDone;
    await expect(b).resolves.toBe('ok');
  });
});
