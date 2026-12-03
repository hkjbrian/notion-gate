import { textResult } from '../errors.js';
import { whoamiJson, whoamiText } from '../whoami.js';
import type { ToolDef } from './gate.js';

export const whoamiTool: ToolDef<{}> = {
  name: 'whoami',
  title: 'notion-gate whoami',
  description:
    '이 프로젝트에서 쓸 수 있는 Notion 워크스페이스 별칭, workspace_id, 권한 상한·요청·실효 권한, 감지 근거(어느 .notion-gate.json, 승인 여부)를 보여 준다. 네트워크를 쓰지 않는다.',
  inputSchema: {},
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  need: null,
  async handler(_args, _ctx, rt) {
    const r = await rt.resolvePolicy();
    return textResult(`${whoamiText(r)}\n\nJSON:\n${JSON.stringify(whoamiJson(r), null, 2)}`);
  },
};
