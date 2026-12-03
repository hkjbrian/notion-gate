// 실효 권한 계산. I/O는 전부 주입받는 순수 함수다.
import { approvalState, sha256, type ApprovalState } from './approval.js';
import { findProjectFile, startDir, type FsProbe, type StartDir } from './detect.js';
import { normalizeKey, type Env, type Platform } from './paths.js';
import {
  compactId,
  minPerm,
  ProjectPolicySchema,
  type DeclaredCap,
  type Perm,
  type ProjectPolicy,
  type UserConfig,
} from './schema.js';

export interface Effective {
  alias: string;
  workspace_id: string;
  workspace_name?: string;
  ceiling: Perm;
  requested: Perm;
  effective: Perm;
  declared: DeclaredCap;
  write_parents?: string[];
  /** 강등 사유 등 사람이 읽을 설명 */
  notes: string[];
}

export interface Inactive {
  alias: string;
  code: 'NOT_IN_USER_CONFIG' | 'WORKSPACE_MISMATCH';
  reason: string;
}

export interface Resolution {
  start: StartDir;
  projectFile?: string;
  projectKey?: string;
  hash?: string;
  approval?: ApprovalState;
  defaultAlias?: string;
  active: Map<string, Effective>;
  inactive: Inactive[];
  error?: { code: 'POLICY_INVALID'; message: string };
}

export interface ResolveInput {
  env: Env;
  roots?: string[];
  cwd: string;
  platform: Platform;
  home: string;
  userCfg: UserConfig;
  fs: FsProbe & { readFile(p: string): string };
}

/** declared capability가 read면 read까지만, read_write면 trash까지 허용. */
const capCeiling = (d: DeclaredCap): Perm => (d === 'read' ? 'read' : 'trash');

export function computeEffective(ceiling: Perm, requested: Perm, declared: DeclaredCap): Perm {
  return minPerm(ceiling, requested, capCeiling(declared));
}

export function resolve(input: ResolveInput): Resolution {
  const { env, platform, home, userCfg } = input;
  const start = startDir(env, input.roots, input.cwd, platform);
  const projectFile = findProjectFile(start.dir, { platform, home, fs: input.fs });
  const active = new Map<string, Effective>();
  const inactive: Inactive[] = [];

  if (!projectFile) {
    // 프로젝트 파일이 없으면 모든 별칭을 read로만, default 없음.
    for (const [alias, ws] of Object.entries(userCfg.workspaces)) {
      active.set(alias, {
        alias,
        workspace_id: ws.workspace_id,
        workspace_name: ws.workspace_name,
        ceiling: ws.max_permission,
        requested: 'read',
        effective: computeEffective(ws.max_permission, 'read', ws.declared_capability),
        declared: ws.declared_capability,
        notes: ['프로젝트 파일 없음 → read'],
      });
    }
    return { start, active, inactive };
  }

  const projectKey = normalizeKey(projectFile, platform);
  let raw: string;
  let policy: ProjectPolicy;
  try {
    raw = input.fs.readFile(projectFile);
    const parsed = ProjectPolicySchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
      return { start, projectFile, projectKey, active, inactive, error: { code: 'POLICY_INVALID', message: msg } };
    }
    policy = parsed.data;
  } catch (e) {
    return {
      start,
      projectFile,
      projectKey,
      active,
      inactive,
      error: { code: 'POLICY_INVALID', message: `${projectFile}를 읽거나 파싱하지 못했다: ${(e as Error).message}` },
    };
  }

  const hash = sha256(raw);
  const approval = approvalState(userCfg, projectKey, hash);
  const approved = approval === 'approved';

  for (const [alias, pw] of Object.entries(policy.workspaces)) {
    const uw = userCfg.workspaces[alias];
    if (!uw) {
      inactive.push({ alias, code: 'NOT_IN_USER_CONFIG', reason: `사용자 설정에 "${alias}"가 없다(notion-gate setup ${alias})` });
      continue;
    }
    if (compactId(uw.workspace_id) !== compactId(pw.workspace_id)) {
      inactive.push({
        alias,
        code: 'WORKSPACE_MISMATCH',
        reason: `프로젝트 파일의 workspace_id가 사용자 설정과 다르다`,
      });
      continue;
    }
    const notes: string[] = [];
    let requested = pw.permission;
    if (!approved && requested !== 'read') {
      notes.push(
        approval === 'changed'
          ? `프로젝트 파일이 승인 후 바뀜 → ${requested}를 read로 강등(notion-gate approve)`
          : `프로젝트 파일 미승인 → ${requested}를 read로 강등(notion-gate approve)`,
      );
      requested = 'read';
    }
    const effective = computeEffective(uw.max_permission, requested, uw.declared_capability);
    if (effective !== requested) notes.push(`상한 ${uw.max_permission}·토큰 능력 ${uw.declared_capability}로 ${effective}`);
    active.set(alias, {
      alias,
      workspace_id: uw.workspace_id,
      workspace_name: uw.workspace_name,
      ceiling: uw.max_permission,
      requested: pw.permission,
      effective,
      declared: uw.declared_capability,
      write_parents: pw.write_parents?.map(compactId),
      notes,
    });
  }

  return { start, projectFile, projectKey, hash, approval, defaultAlias: policy.default, active, inactive };
}
