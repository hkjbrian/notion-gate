import { z } from 'zod';
import { GateError, textResult } from '../errors.js';
import { parseNotionId } from '../notion/ids.js';
import { pageTitle, parentOf, simplifyProperties } from '../notion/render.js';
import { json, workspaceArg } from './common.js';
import { checkParent, type ToolDef } from './gate.js';

const FORBIDDEN = new Set(['in_trash', 'archived', 'is_archived']);

const shape = {
  workspace: workspaceArg,
  page_id: z.string().min(1),
  properties: z.record(z.string(), z.unknown()).describe('바꿀 속성(Notion 형식). 본문·휴지통 상태는 바꾸지 않는다'),
};

export const updatePageTool: ToolDef<typeof shape> = {
  name: 'update_page',
  title: 'Notion 페이지 속성 수정',
  description:
    '페이지 속성만 수정한다(본문 교체·휴지통 이동 불가 — 휴지통은 trash_page). 수정 전 값은 감사 로그에 남는다. write 권한 필요.',
  inputSchema: shape,
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  need: 'write',
  async handler(args, ctx) {
    const c = ctx!;
    const bad = Object.keys(args.properties).filter((k) => FORBIDDEN.has(k));
    if (bad.length) throw new GateError('INVALID_INPUT', `${bad.join(', ')}는 update_page로 바꿀 수 없다. 휴지통 이동은 trash_page를 쓴다.`);
    if (Object.keys(args.properties).length === 0) throw new GateError('INVALID_INPUT', '바꿀 속성이 없다.');
    const id = parseNotionId(args.page_id);
    c.audit.target_id = id;
    const page = await c.client.getPage(id);
    const parent = parentOf(page);
    c.audit.before = { title: pageTitle(page), properties: simplifyProperties(page.properties), parent };
    checkParent(c.eff, [parent?.id, page.parent?.data_source_id, page.parent?.database_id], '대상 페이지');
    const r = await c.client.updatePage(id, { properties: args.properties });
    return textResult(`속성을 수정했다.\n${json({ workspace: c.alias, id: r.id ?? id, url: r.url, title: pageTitle(r) })}`);
  },
};
