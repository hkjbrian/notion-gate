import type { Me, NotionClient } from '../notion/client.js';
import { loadUserConfig, saveUserConfig } from '../policy/config.js';
import { AliasSchema, compactId, PERMS, permRank, type DeclaredCap, type Perm, type UserConfig } from '../policy/schema.js';
import { SecretStore, type KeyringFactory, type TokenSource } from '../secrets/store.js';
import { confirm, type CliIO } from './io.js';

export interface SetupDeps {
  configDir: string;
  env: Record<string, string | undefined>;
  platform: string;
  keyring?: KeyringFactory;
  makeClient(token: string): NotionClient;
}

export function makeSecretStore(cfg: UserConfig, d: SetupDeps, io: CliIO): SecretStore {
  return new SecretStore({
    configDir: d.configDir,
    env: d.env,
    platform: d.platform,
    allowFileSecrets: cfg.allow_file_secrets === true,
    keyring: d.keyring,
    warn: (m) => io.err(`경고: ${m}`),
  });
}

/** 확인이 끝난 토큰을 저장하고 별칭을 사용자 설정에 기록한다. */
export function storeWorkspace(
  alias: string,
  token: string,
  me: Me & { workspaceId: string },
  perms: { max: Perm; cap: DeclaredCap },
  d: SetupDeps,
  io: CliIO,
): TokenSource {
  const cfg = loadUserConfig(d.configDir);
  const where = makeSecretStore(cfg, d, io).set(alias, token);
  cfg.workspaces[alias] = {
    workspace_id: me.workspaceId,
    workspace_name: me.workspaceName,
    max_permission: perms.max,
    declared_capability: perms.cap,
  };
  saveUserConfig(d.configDir, cfg);
  return where;
}

export async function setupCmd(alias: string | undefined, flags: Record<string, string | true>, io: CliIO, d: SetupDeps): Promise<number> {
  if (!io.isTTY) {
    io.err('setup은 터미널(TTY)에서만 실행한다. 토큰을 파이프·인자로 넘기지 않는다.');
    return 2;
  }
  const a = AliasSchema.safeParse(alias);
  if (!a.success) {
    io.err('사용법: notion-gate setup <별칭> [--max read|write|trash] [--cap read|read_write]  (별칭: 소문자·숫자·-·_)');
    return 2;
  }
  const max = (flags.max ?? 'read') as Perm;
  const cap = (flags.cap ?? 'read') as DeclaredCap;
  if (!PERMS.includes(max)) return (io.err(`--max는 ${PERMS.join('|')} 중 하나`), 2);
  if (cap !== 'read' && cap !== 'read_write') return (io.err('--cap은 read|read_write 중 하나'), 2);
  if (permRank(max) > permRank('read')) {
    const ok = await confirm(io, `"${a.data}"의 권한 상한을 ${max}로 둔다. 이 별칭을 쓰는 프로젝트가 Notion에 쓸 수 있게 된다. 계속할까?`);
    if (!ok) return (io.err('취소했다.'), 1);
  }
  if (cap === 'read' && max !== 'read') io.err(`참고: 토큰 능력을 read로 선언하면 상한이 ${max}여도 실효 권한은 read다.`);

  const token = (await io.promptHidden(`"${a.data}" 내부 통합 토큰(입력은 보이지 않는다): `)).trim();
  if (!token) return (io.err('토큰이 비어 있다.'), 1);
  if (!/^(ntn_|secret_)/.test(token)) io.err('경고: 내부 통합 토큰은 보통 ntn_ 또는 secret_로 시작한다.');

  const me = await d.makeClient(token).me();
  if (me.ownerType && me.ownerType !== 'workspace') {
    io.err(`이 토큰의 owner는 "${me.ownerType}"다. v1은 내부 통합(owner = workspace) 토큰만 받는다.`);
    return 1;
  }
  if (!me.workspaceId) {
    io.err('/users/me 응답에서 workspace_id를 찾지 못했다(문서 스키마 bot.workspace_id). 저장하지 않는다.');
    return 1;
  }
  io.out(`확인: workspace_id ${me.workspaceId}, workspace_name ${me.workspaceName ?? '—'}, owner ${me.ownerType ?? '(응답에 없음)'}`);

  const cfg = loadUserConfig(d.configDir);
  const prev = cfg.workspaces[a.data];
  if (prev && compactId(prev.workspace_id) !== compactId(me.workspaceId)) {
    const ok = await confirm(io, `"${a.data}"는 지금 다른 워크스페이스(${prev.workspace_id})를 가리킨다. 바꿀까?`);
    if (!ok) return (io.err('취소했다.'), 1);
  }
  const where = storeWorkspace(a.data, token, { ...me, workspaceId: me.workspaceId }, { max, cap }, d, io);
  io.out(`저장했다: 토큰 → ${where === 'keyring' ? 'OS 키링' : '파일 폴백'}, 설정 → ${d.configDir}`);
  return 0;
}
