import { z } from 'zod';
import { GateError, textResult } from '../errors.js';
import type { Json } from '../notion/client.js';
import { parseNotionId } from '../notion/ids.js';
import { normalizeBlocks, richText, textToBlocks } from '../notion/render.js';
import { appendInChunks, blocksArg } from './blocks.js';
import { json, workspaceArg } from './common.js';
import { checkParent, type ToolDef } from './gate.js';

const shape = {
  workspace: workspaceArg,
  parent: z
    .union([z.object({ page_id: z.string().min(1) }).strict(), z.object({ data_source_id: z.string().min(1) }).strict()])
    .describe('부모: { page_id } 또는 { data_source_id }'),
  title: z.string().min(1).max(2000),
  properties: z.record(z.string(), z.unknown()).optional().describe('data source 부모일 때 추가 속성(Notion 형식 그대로)'),
  markdown: z.string().max(400_000).optional().describe('본문(Notion-flavored Markdown v2). blocks·text와 함께 쓰지 않는다'),
  text: z.string().max(400_000).optional().describe('본문 평문. 빈 줄로 문단을 나눈다'),
  blocks: blocksArg.describe('본문 블록 배열(Notion 형식). 100개 초과면 생성 후 나눠 붙인다'),
};

export const createPageTool: ToolDef<typeof shape> = {
  name: 'create_page',
  title: 'Notion 페이지 만들기',
  description:
    '페이지 아래 또는 data source 안에 새 페이지를 만든다. 프로젝트의 write_parents가 있으면 그 안의 부모에만 만든다. write 권한 필요.',
  inputSchema: shape,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  need: 'write',
  async handler(args, ctx) {
    const c = ctx!;
    const bodies = [args.markdown, args.text, args.blocks].filter((v) => v !== undefined);
    if (bodies.length > 1) throw new GateError('INVALID_INPUT', 'markdown·text·blocks 중 하나만 준다.');

    const body: Json = {};
    if ('page_id' in args.parent) {
      const pid = parseNotionId(args.parent.page_id);
      checkParent(c.eff, [pid], '새 페이지');
      body.parent = { type: 'page_id', page_id: pid };
      if (args.properties) throw new GateError('INVALID_INPUT', '페이지 부모 아래에는 title 외 properties를 줄 수 없다.');
      body.properties = { title: { title: richText(args.title) } };
    } else {
      const dsId = parseNotionId(args.parent.data_source_id);
      const ds = await c.client.retrieveDataSource(dsId);
      const dbId = ds.parent?.type === 'database_id' ? (ds.parent.database_id as string) : undefined;
      checkParent(c.eff, [dsId, dbId], '새 페이지');
      const titleProp = Object.entries((ds.properties ?? {}) as Record<string, Json>).find(([, p]) => p?.type === 'title')?.[0];
      if (!titleProp) throw new GateError('INVALID_INPUT', 'data source에서 title 속성을 찾지 못했다.');
      body.parent = { type: 'data_source_id', data_source_id: dsId };
      body.properties = { ...(args.properties ?? {}), [titleProp]: { title: richText(args.title) } };
    }
    c.audit.target_id = (body.parent as Json)[(body.parent as Json).type];

    let rest: Json[] = [];
    if (args.markdown !== undefined) {
      body.markdown = args.markdown;
      body.markdown_version = 'v2';
    } else {
      const blocks = args.text !== undefined ? textToBlocks(args.text) : normalizeBlocks((args.blocks ?? []) as Json[]);
      body.children = blocks.slice(0, 100);
      rest = blocks.slice(100);
    }
    const page = await c.client.createPage(body);
    c.audit.target_id = page.id;
    let extra = '';
    if (rest.length) {
      try {
        const r = await appendInChunks(c.client, page.id, rest, undefined);
        extra = ` 나머지 블록 ${r.blocks}개를 ${r.chunks}번에 나눠 붙였다.`;
      } catch (e) {
        throw new GateError(
          e instanceof GateError ? e.code : 'PARTIAL_WRITE',
          `페이지는 만들어졌다(${page.id}, ${page.url ?? ''}). 첫 100블록 이후 본문 추가 중: ${(e as Error).message}`,
        );
      }
    }
    return textResult(`페이지를 만들었다.${extra}\n${json({ workspace: c.alias, id: page.id, url: page.url })}`);
  },
};
