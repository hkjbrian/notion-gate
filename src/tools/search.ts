import { z } from 'zod';
import { textResult } from '../errors.js';
import { objectTitle, parentOf } from '../notion/render.js';
import { wrapUntrusted } from '../util/wrap.js';
import { json, workspaceArg } from './common.js';
import type { ToolDef } from './gate.js';

const shape = {
  workspace: workspaceArg,
  query: z.string().max(500).describe('검색어(제목 기준). 빈 문자열이면 연결된 전체에서 최근순.'),
  filter: z.enum(['page', 'data_source']).optional().describe('결과 종류 제한'),
  cursor: z.string().optional().describe('이전 결과의 next_cursor'),
  page_size: z.number().int().min(1).max(100).optional().describe('기본 20, 최대 100'),
};

export const searchTool: ToolDef<typeof shape> = {
  name: 'search',
  title: 'Notion 검색',
  description: '통합에 연결된 페이지·데이터 소스를 제목으로 찾는다. 제목·ID·URL·부모만 돌려준다.',
  inputSchema: shape,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  need: 'read',
  async handler(args, ctx) {
    const body: Record<string, unknown> = { query: args.query, page_size: args.page_size ?? 20 };
    if (args.filter) body.filter = { property: 'object', value: args.filter };
    if (args.cursor) body.start_cursor = args.cursor;
    const r = await ctx!.client.search(body);
    const results = ((r.results ?? []) as Record<string, any>[]).map((o) => ({
      object: o.object,
      id: o.id,
      title: objectTitle(o),
      url: o.url,
      parent: parentOf(o),
    }));
    const out = { workspace: ctx!.alias, results, has_more: Boolean(r.has_more), next_cursor: r.next_cursor ?? null };
    return textResult(wrapUntrusted(json(out), { workspace: ctx!.alias, kind: 'search' }));
  },
};
