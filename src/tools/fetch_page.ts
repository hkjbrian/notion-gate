import { z } from 'zod';
import { GateError, textResult } from '../errors.js';
import { parseNotionId } from '../notion/ids.js';
import { pageTitle, parentOf, simplifyProperties, summarizeBlock } from '../notion/render.js';
import { paginate, wrapUntrusted } from '../util/wrap.js';
import { json, workspaceArg } from './common.js';
import type { ToolDef } from './gate.js';

const shape = {
  workspace: workspaceArg,
  id_or_url: z.string().min(1).describe('페이지 ID 또는 Notion URL'),
  cursor: z.string().regex(/^\d+$/).optional().describe('이전 결과의 next_cursor(문자 오프셋)'),
  max_chars: z.number().int().min(1000).max(200_000).optional().describe('한 번에 돌려줄 최대 문자 수(기본 40000)'),
};

export const fetchPageTool: ToolDef<typeof shape> = {
  name: 'fetch_page',
  title: 'Notion 페이지 읽기',
  description:
    '페이지 속성과 본문(공식 /markdown 엔드포인트)을 읽는다. 결과는 신뢰하지 않는 데이터 구분자로 감싸며, 길면 next_cursor로 이어 읽는다.',
  inputSchema: shape,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  need: 'read',
  async handler(args, ctx) {
    const c = ctx!;
    const id = parseNotionId(args.id_or_url);
    c.audit.target_id = id;
    const page = await c.client.getPage(id);
    const header = {
      id: page.id,
      title: pageTitle(page),
      url: page.url,
      parent: parentOf(page),
      in_trash: page.in_trash,
      last_edited_time: page.last_edited_time,
      properties: simplifyProperties(page.properties),
    };
    let body: string;
    try {
      const md = await c.client.getPageMarkdown(id);
      body = String(md.markdown ?? '');
      const unknown = (md.unknown_block_ids ?? []) as string[];
      if (md.truncated) body += '\n\n[notion-gate] 본문이 Notion 한도(약 2만 블록)에서 잘렸다. 아래 ID를 fetch_page로 다시 읽을 수 있다.';
      if (unknown.length) {
        body += `\n\n[notion-gate] 불러오지 못한 블록 ${unknown.length}개(미지원 블록·공유 안 된 하위 페이지·잘림): ${unknown.join(', ')}`;
      }
    } catch (e) {
      // 없음/권한 없음은 그대로 오류. 그 외(미지원 등)는 블록 API 요약으로 폴백한다.
      if (e instanceof GateError && /^NOTION_(403|404)_/.test(e.code)) throw e;
      const children = await c.client.getBlockChildren(id);
      const lines = ((children.results ?? []) as Record<string, any>[]).map(summarizeBlock);
      body = `[notion-gate] /markdown을 쓸 수 없어(${e instanceof GateError ? e.code : 'error'}) 1단계 블록 요약으로 대신한다.\n${lines.join('\n')}${children.has_more ? '\n(블록이 더 있다)' : ''}`;
    }
    const full = `${json(header)}\n\n---\n\n${body}`;
    const page_ = paginate(full, args.cursor, args.max_chars ?? 40_000);
    const meta = { workspace: c.alias, page: id, chars: `${args.cursor ?? 0}-${Number(args.cursor ?? 0) + page_.text.length}/${page_.total}` };
    const tail = page_.nextCursor ? `\nnext_cursor: ${page_.nextCursor}` : '\nnext_cursor: null';
    return textResult(`${wrapUntrusted(page_.text, meta)}${tail}`);
  },
};
