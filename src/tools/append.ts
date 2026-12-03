import { z } from 'zod';
import { GateError, textResult } from '../errors.js';
import type { Json } from '../notion/client.js';
import { parseNotionId } from '../notion/ids.js';
import { normalizeBlocks, pageTitle, parentOf, textToBlocks } from '../notion/render.js';
import { appendInChunks, blocksArg, positionArg, toPosition } from './blocks.js';
import { json, workspaceArg } from './common.js';
import { checkParent, type ToolDef } from './gate.js';

const shape = {
  workspace: workspaceArg,
  page_id: z.string().min(1).describe('내용을 덧붙일 페이지 ID 또는 URL'),
  text: z.string().max(400_000).optional().describe('평문. 빈 줄로 문단을 나누고 2,000자 넘는 문단은 자동 분할'),
  blocks: blocksArg.describe('블록 배열(Notion 형식). 100개 단위로 나눠 순서대로 보낸다'),
  position: positionArg,
};

export const appendTool: ToolDef<typeof shape> = {
  name: 'append',
  title: 'Notion 페이지에 덧붙이기',
  description:
    '페이지 끝(또는 지정 위치)에 블록을 덧붙인다. 기존 내용은 지우거나 바꾸지 않는다. 100블록 단위로 순차 전송하며 중간 실패 시 몇 덩이까지 성공했는지 알려 준다. write 권한 필요.',
  inputSchema: shape,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  need: 'write',
  async handler(args, ctx) {
    const c = ctx!;
    if ((args.text === undefined) === (args.blocks === undefined)) throw new GateError('INVALID_INPUT', 'text와 blocks 중 정확히 하나를 준다.');
    const id = parseNotionId(args.page_id);
    c.audit.target_id = id;
    if (c.eff.write_parents) {
      const page = await c.client.getPage(id);
      const parent = parentOf(page);
      c.audit.before = { title: pageTitle(page), parent };
      // 대상 페이지 자신이 목록에 있거나, 바로 위 부모가 목록에 있으면 허용.
      checkParent(c.eff, [id, parent?.id], '대상 페이지');
    }
    const blocks = args.text !== undefined ? textToBlocks(args.text) : normalizeBlocks(args.blocks as Json[]);
    if (blocks.length === 0) throw new GateError('INVALID_INPUT', '덧붙일 내용이 없다.');
    const r = await appendInChunks(c.client, id, blocks, toPosition(args.position));
    return textResult(`블록 ${r.blocks}개를 ${r.chunks}번에 나눠 덧붙였다.\n${json({ workspace: c.alias, page_id: id })}`);
  },
};
