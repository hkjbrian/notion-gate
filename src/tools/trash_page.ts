import { z } from 'zod';
import { GateError, textResult } from '../errors.js';
import { parseNotionId } from '../notion/ids.js';
import { pageTitle, parentOf, simplifyProperties } from '../notion/render.js';
import { json, workspaceArg } from './common.js';
import { checkParent, type ToolDef } from './gate.js';

const shape = {
  workspace: workspaceArg,
  page_id: z.string().min(1),
  confirm_title: z.string().describe('대상 페이지의 현재 제목. 정확히 같아야 휴지통으로 옮긴다'),
};

export const trashPageTool: ToolDef<typeof shape> = {
  name: 'trash_page',
  title: 'Notion 페이지 휴지통으로 이동',
  description:
    '페이지를 휴지통으로 옮긴다(in_trash: true). 영구 삭제가 아니며 Notion 화면에서 복원할 수 있다. confirm_title이 현재 제목과 같아야 한다. trash 권한 필요.',
  inputSchema: shape,
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  need: 'trash',
  async handler(args, ctx) {
    const c = ctx!;
    const id = parseNotionId(args.page_id);
    c.audit.target_id = id;
    const page = await c.client.getPage(id);
    const title = pageTitle(page);
    const parent = parentOf(page);
    c.audit.before = { title, properties: simplifyProperties(page.properties), parent };
    checkParent(c.eff, [parent?.id, page.parent?.data_source_id, page.parent?.database_id], '대상 페이지');
    if (page.in_trash === true) return textResult(`이미 휴지통에 있다.\n${json({ workspace: c.alias, id })}`);
    if (title.trim() !== args.confirm_title.trim()) {
      throw new GateError('TITLE_MISMATCH', `confirm_title이 현재 제목과 다르다. 현재 제목: "${title}"`);
    }
    await c.client.updatePage(id, { in_trash: true });
    return textResult(`휴지통으로 옮겼다(Notion에서 복원 가능).\n${json({ workspace: c.alias, id, title })}`);
  },
};
