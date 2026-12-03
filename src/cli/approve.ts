import path from 'node:path';
import { sha256, withApproval } from '../policy/approval.js';
import { loadUserConfig, saveUserConfig } from '../policy/config.js';
import { findProjectFile, type FsProbe } from '../policy/detect.js';
import { normalizeKey, type Platform } from '../policy/paths.js';
import { ProjectPolicySchema } from '../policy/schema.js';
import { confirm, type CliIO } from './io.js';

export interface ApproveDeps {
  configDir: string;
  platform: Platform;
  home: string;
  fs: FsProbe & { readFile(p: string): string };
  now: () => Date;
}

export async function approveCmd(target: string, io: CliIO, d: ApproveDeps): Promise<number> {
  if (!io.isTTY) {
    io.err('approve는 터미널(TTY)에서 사람이 직접 실행한다.');
    return 2;
  }
  const found = target.endsWith('.notion-gate.json') ? target : findProjectFile(target, { platform: d.platform, home: d.home, fs: d.fs });
  // 서버는 realpath로 푼 디렉터리 기준의 경로로 승인을 찾는다. 상대 경로나 링크를 그대로 저장하면 승인이 적용되지 않는다.
  const file = found && d.fs.exists(found) ? path.join(d.fs.realpath(path.dirname(path.resolve(found))), path.basename(found)) : found;
  if (!file || !d.fs.exists(file)) {
    io.err(`${target}에서 .notion-gate.json을 찾지 못했다(.git·홈·루트에서 멈춤).`);
    return 1;
  }
  const raw = d.fs.readFile(file);
  let parsed;
  try {
    parsed = ProjectPolicySchema.safeParse(JSON.parse(raw));
  } catch (e) {
    io.err(`JSON 파싱 실패: ${(e as Error).message}`);
    return 1;
  }
  if (!parsed.success) {
    io.err(`형식 오류: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    return 1;
  }
  const cfg = loadUserConfig(d.configDir);
  io.out(`파일: ${file}\n---\n${raw.trimEnd()}\n---`);
  io.out(`기본 별칭: ${parsed.data.default}`);
  for (const [alias, w] of Object.entries(parsed.data.workspaces)) {
    const u = cfg.workspaces[alias];
    const status = !u ? '사용자 설정에 없음(비활성)' : `상한 ${u.max_permission}, 토큰 능력 ${u.declared_capability}`;
    io.out(`  ${alias}: 요청 ${w.permission}${w.write_parents ? `, write_parents ${w.write_parents.length}개` : ', write_parents 없음(연결된 모든 페이지)'} — ${status}`);
  }
  if (!(await confirm(io, '이 내용으로 승인할까? 파일이 바뀌면 다시 승인할 때까지 read로 강등된다.'))) {
    io.err('승인하지 않았다.');
    return 1;
  }
  saveUserConfig(d.configDir, withApproval(cfg, normalizeKey(file, d.platform), sha256(raw), d.now()));
  io.out('승인했다.');
  return 0;
}
