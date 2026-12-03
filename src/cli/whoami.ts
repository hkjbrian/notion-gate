import { verifyAudit } from '../audit/log.js';
import type { Resolution } from '../policy/resolve.js';
import { whoamiJson, whoamiText } from '../whoami.js';
import type { CliIO } from './io.js';

export function whoamiCmd(r: Resolution, flags: Record<string, string | true>, io: CliIO, auditFile: string): number {
  if (flags.json) io.out(JSON.stringify(whoamiJson(r), null, 2));
  else io.out(whoamiText(r));
  if (flags['verify-audit']) {
    const v = verifyAudit(auditFile);
    io.out(v.ok ? `감사 로그 체인 정상: ${v.count}건 (${auditFile})` : `감사 로그 체인 깨짐: ${v.brokenAt}번째 줄 — ${v.reason} (${auditFile})`);
    if (!v.ok) return 3;
  }
  return r.error ? 1 : 0;
}
