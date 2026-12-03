// `notion-gate init`: 처음 쓰는 사람이 토큰 저장 → 접근 확인 → Claude Code 등록을 한 번에 끝낸다.
import { GateError } from '../errors.js';
import type { Me, NotionClient } from '../notion/client.js';
import { loadUserConfig } from '../policy/config.js';
import { findProjectFile, PROJECT_FILE, type FsProbe } from '../policy/detect.js';
import { normalizeKey, pathFor, type Platform } from '../policy/paths.js';
import { AliasSchema, compactId, permRank, ProjectPolicySchema, type ProjectPolicy } from '../policy/schema.js';
import { confirm, type CliIO } from './io.js';
import { registerWithClaude, type ClaudeCli, type SelfInfo } from './register.js';
import { makeSecretStore, storeWorkspace, type SetupDeps } from './setup.js';

export const PORTAL_URL = 'https://app.notion.com/developers/connections';

export interface InitDeps extends SetupDeps {
  home: string;
  cwd: string;
  fs: FsProbe & { readFile(p: string): string; createFile(p: string, content: string): void };
  claude: ClaudeCli;
  self: SelfInfo;
}

interface Ready {
  client: NotionClient;
  workspaceId: string;
}

const describe = (e: unknown): string => (e instanceof GateError ? `${e.code}: ${e.message}` : (e as Error).message);

function readPolicy(file: string, d: InitDeps): ProjectPolicy {
  let json: unknown;
  try {
    json = JSON.parse(d.fs.readFile(file));
  } catch (e) {
    throw new Error(`${file}를 읽거나 파싱하지 못했다: ${(e as Error).message}`);
  }
  const parsed = ProjectPolicySchema.safeParse(json);
  if (!parsed.success) {
    throw new Error(`${file} 형식 오류: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')}`);
  }
  return parsed.data;
}

function connectionGuide(io: CliIO): void {
  io.out(`
1. ${PORTAL_URL} 에서 connection을 만든다(Authentication method: API token, capability는 Read content만)
2. 읽게 할 페이지에서 ••• → Connections → + Add connection
`);
}

/** 별칭 하나를 쓸 수 있는 상태로 만든다. 실패하면 undefined. */
async function ensureAlias(alias: string, expectedId: string | undefined, io: CliIO, d: InitDeps): Promise<Ready | undefined> {
  const cfg = loadUserConfig(d.configDir);
  const prev = cfg.workspaces[alias];
  if (prev && (!expectedId || compactId(prev.workspace_id) === compactId(expectedId))) {
    const stored = makeSecretStore(cfg, d, io).get(alias).result;
    if (stored) {
      const client = d.makeClient(stored.token);
      try {
        const me = await client.me();
        if (me.workspaceId && compactId(me.workspaceId) === compactId(prev.workspace_id)) {
          io.out(`"${alias}"는 이미 설정돼 있다(${me.workspaceName ?? me.workspaceId}). 토큰 입력을 건너뛴다.`);
          return { client, workspaceId: me.workspaceId };
        }
        io.err(`저장된 "${alias}" 토큰이 다른 워크스페이스를 가리킨다. 새 토큰을 입력한다.`);
      } catch (e) {
        io.err(`저장된 "${alias}" 토큰을 확인하지 못했다(${describe(e)}). 새 토큰을 입력한다.`);
      }
    }
  }

  connectionGuide(io);
  const token = (await io.promptHidden(`"${alias}" 토큰 (입력은 보이지 않는다): `)).trim();
  if (!token) {
    io.err('토큰이 비어 있다.');
    return undefined;
  }
  const client = d.makeClient(token);
  let me: Me;
  try {
    me = await client.me();
  } catch (e) {
    // 오류 메시지에 토큰이 섞여 들어와도 출력하지 않는다.
    io.err(`토큰 확인에 실패했다: ${describe(e).split(token).join('[가림]')}`);
    return undefined;
  }
  if (me.ownerType && me.ownerType !== 'workspace') {
    io.err(`이 토큰의 owner는 "${me.ownerType}"다. 내부 connection(owner = workspace) 토큰만 받는다.`);
    return undefined;
  }
  if (!me.workspaceId) {
    io.err('/users/me 응답에서 workspace_id를 찾지 못했다. 저장하지 않는다.');
    return undefined;
  }
  if (expectedId && compactId(me.workspaceId) !== compactId(expectedId)) {
    io.err(`이 토큰은 다른 워크스페이스(${me.workspaceId}) 것이다. 프로젝트 파일은 ${expectedId}를 요구한다. 저장하지 않는다.`);
    return undefined;
  }
  if (prev && compactId(prev.workspace_id) !== compactId(me.workspaceId)) {
    if (!(await confirm(io, `"${alias}"는 지금 다른 워크스페이스(${prev.workspace_id})를 가리킨다. 바꿀까?`))) {
      io.err('바꾸지 않았다.');
      return undefined;
    }
  }
  // 같은 워크스페이스의 기존 상한·능력은 그대로 둔다. init은 권한을 올리지도 낮추지도 않는다.
  const same = prev && compactId(prev.workspace_id) === compactId(me.workspaceId);
  const perms = same ? { max: prev.max_permission, cap: prev.declared_capability } : { max: 'read' as const, cap: 'read' as const };
  const where = storeWorkspace(alias, token, { ...me, workspaceId: me.workspaceId }, perms, d, io);
  io.out(`확인: ${me.workspaceName ?? me.workspaceId}. 토큰을 ${where === 'keyring' ? 'OS 키링' : '파일 폴백'}에 저장했다.`);
  return { client, workspaceId: me.workspaceId };
}

async function checkAccess(client: NotionClient, io: CliIO): Promise<void> {
  for (;;) {
    let count: number;
    let more: boolean;
    try {
      const r = await client.search({ query: '', page_size: 5 });
      count = ((r.results ?? []) as unknown[]).length;
      more = Boolean(r.has_more);
    } catch (e) {
      io.err(`접근 확인을 하지 못했다: ${describe(e)}`);
      return;
    }
    if (count > 0) {
      io.out(`읽을 수 있는 항목: ${count}개${more ? ' 이상' : ''}`);
      return;
    }
    io.out('읽을 수 있는 페이지가 없다. 노션 페이지에서 ••• → Connections → + Add connection으로 connection을 추가한다.');
    const a = (await io.prompt('추가한 뒤 Enter로 다시 확인한다(s: 건너뛰기) ')).trim().toLowerCase();
    if (a === 's') return;
  }
}

function newFileDir(d: InitDeps): string | undefined {
  const platform = d.platform as Platform;
  const p = pathFor(platform);
  const real = (x: string) => {
    try {
      return d.fs.realpath(p.resolve(x));
    } catch {
      return p.resolve(x);
    }
  };
  const start = real(d.cwd);
  let dir = start;
  while (!d.fs.exists(p.join(dir, '.git'))) {
    const parent = p.dirname(dir);
    if (parent === dir) {
      dir = start;
      break;
    }
    dir = parent;
  }
  // 홈·루트의 파일은 읽지 않으므로 만들지도 않는다.
  const key = normalizeKey(dir, platform);
  if (key === normalizeKey(real(d.home), platform) || key === normalizeKey(p.dirname(dir), platform)) return undefined;
  return dir;
}

async function offerProjectFile(alias: string, workspaceId: string, io: CliIO, d: InitDeps): Promise<void> {
  const dir = newFileDir(d);
  if (!dir) {
    io.out('홈·루트 디렉터리에는 프로젝트 파일을 만들지 않는다. 프로젝트 폴더에서 init을 실행하면 만들 수 있다.');
    return;
  }
  const file = pathFor(d.platform as Platform).join(dir, PROJECT_FILE);
  if (!(await confirm(io, `읽기 전용 프로젝트 파일을 만들까? (${file}, 토큰은 들어가지 않는다)`))) return;
  const policy: ProjectPolicy = { version: 1, default: alias, workspaces: { [alias]: { workspace_id: workspaceId, permission: 'read' } } };
  d.fs.createFile(file, `${JSON.stringify(policy, null, 2)}\n`);
  io.out(`만들었다: ${file}`);
}

export async function initCmd(io: CliIO, d: InitDeps): Promise<number> {
  if (!io.isTTY) {
    io.err('init은 터미널(TTY)에서 사람이 실행한다. 토큰을 파이프·인자로 넘기지 않는다.');
    return 2;
  }
  const file = findProjectFile(d.cwd, { platform: d.platform as Platform, home: d.home, fs: d.fs });
  if (file) {
    let policy: ProjectPolicy;
    try {
      policy = readPolicy(file, d);
    } catch (e) {
      io.err(describe(e));
      return 1;
    }
    const aliases = [policy.default, ...Object.keys(policy.workspaces).filter((a) => a !== policy.default)];
    io.out(`설정 파일: ${file}`);
    for (const alias of aliases) {
      const want = policy.workspaces[alias]!;
      if (alias !== policy.default && !(await confirm(io, `"${alias}"(요청: ${want.permission})도 설정할까?`))) continue;
      io.out(`별칭 "${alias}" — 요청 권한: ${want.permission}`);
      const ready = await ensureAlias(alias, want.workspace_id, io, d);
      if (!ready) return 1;
      await checkAccess(ready.client, io);
      const ceiling = loadUserConfig(d.configDir).workspaces[alias]!.max_permission;
      if (permRank(want.permission) > permRank(ceiling)) {
        io.out(
          `이 프로젝트는 ${want.permission}를 요청하지만 상한은 ${ceiling}다. init은 권한을 올리지 않는다. 필요하면 쓰기 capability가 있는 토큰으로 ` +
            `notion-gate setup ${alias} --max ${want.permission} --cap read_write 를 실행한 뒤 notion-gate approve 를 실행한다.`,
        );
      }
    }
  } else {
    io.out('프로젝트 설정 파일(.notion-gate.json)이 없다.');
    const input = (await io.prompt('워크스페이스 별칭 [team] ')).trim() || 'team';
    const alias = AliasSchema.safeParse(input);
    if (!alias.success) {
      io.err('별칭은 소문자·숫자·-·_로 1~32자다.');
      return 2;
    }
    const ready = await ensureAlias(alias.data, undefined, io, d);
    if (!ready) return 1;
    await checkAccess(ready.client, io);
    await offerProjectFile(alias.data, ready.workspaceId, io, d);
  }
  return registerWithClaude(io, d.claude, d.self, d.platform);
}
