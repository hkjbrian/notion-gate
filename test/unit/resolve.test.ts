import { describe, expect, it } from 'vitest';
import { sha256, withApproval } from '../../src/policy/approval.js';
import { normalizeKey } from '../../src/policy/paths.js';
import { computeEffective, resolve, type ResolveInput } from '../../src/policy/resolve.js';
import { emptyUserConfig, minPerm, type DeclaredCap, type Perm, type UserConfig } from '../../src/policy/schema.js';
import { WS_A, WS_B } from '../fixtures/fake.js';

// 가상 파일시스템(posix). /home/u가 홈, /home/u/proj가 git 저장소.
function vfs(files: Record<string, string>, dirs: string[] = ['/home/u/proj/.git']) {
  return {
    exists: (p: string) => p in files || dirs.includes(p),
    realpath: (p: string) => p,
    readFile: (p: string) => {
      if (!(p in files)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return files[p]!;
    },
  };
}

const PF = '/home/u/proj/.notion-gate.json';

function userCfg(ws: Record<string, { id?: string; max: Perm; cap: DeclaredCap }>): UserConfig {
  const c = emptyUserConfig();
  for (const [a, v] of Object.entries(ws)) {
    c.workspaces[a] = { workspace_id: v.id ?? WS_A, max_permission: v.max, declared_capability: v.cap, workspace_name: `${a} ws` };
  }
  return c;
}

function project(p: Record<string, { id?: string; perm: Perm; parents?: string[] }>, def = Object.keys(p)[0]!): string {
  return JSON.stringify({
    version: 1,
    default: def,
    workspaces: Object.fromEntries(
      Object.entries(p).map(([a, v]) => [a, { workspace_id: v.id ?? WS_A, permission: v.perm, ...(v.parents ? { write_parents: v.parents } : {}) }]),
    ),
  });
}

function run(cfg: UserConfig, files: Record<string, string>, extra: Partial<ResolveInput> = {}) {
  return resolve({ env: {}, cwd: '/home/u/proj/src', platform: 'linux', home: '/home/u', userCfg: cfg, fs: vfs(files), ...extra });
}

function approved(cfg: UserConfig, raw: string): UserConfig {
  return withApproval(cfg, normalizeKey(PF, 'linux'), sha256(raw), new Date('2026-01-01T00:00:00Z'));
}

describe('minPerm / computeEffective table', () => {
  const P: Perm[] = ['read', 'write', 'trash'];
  const cases: [Perm, Perm, DeclaredCap, Perm][] = [];
  for (const c of P) for (const r of P) for (const d of ['read', 'read_write'] as DeclaredCap[]) {
    const expected = d === 'read' ? 'read' : minPerm(c, r);
    cases.push([c, r, d, expected]);
  }
  it.each(cases)('ceiling=%s requested=%s declared=%s → %s', (c, r, d, e) => {
    expect(computeEffective(c, r, d)).toBe(e);
  });
  it('trash only when ceiling and requested are both trash', () => {
    expect(computeEffective('trash', 'write', 'read_write')).toBe('write');
    expect(computeEffective('write', 'trash', 'read_write')).toBe('write');
    expect(computeEffective('trash', 'trash', 'read_write')).toBe('trash');
  });
});

describe('resolve', () => {
  it('no project file → every alias read, no default', () => {
    const r = run(userCfg({ a: { max: 'trash', cap: 'read_write' }, b: { id: WS_B, max: 'write', cap: 'read_write' } }), {});
    expect(r.projectFile).toBeUndefined();
    expect(r.defaultAlias).toBeUndefined();
    expect([...r.active.values()].map((e) => e.effective)).toEqual(['read', 'read']);
  });

  it('approved project file → requested permission applies', () => {
    const raw = project({ a: { perm: 'write' } });
    const r = run(approved(userCfg({ a: { max: 'trash', cap: 'read_write' } }), raw), { [PF]: raw });
    expect(r.approval).toBe('approved');
    expect(r.defaultAlias).toBe('a');
    expect(r.active.get('a')!.effective).toBe('write');
  });

  it('never approved → downgraded to read with reason', () => {
    const raw = project({ a: { perm: 'write' } });
    const r = run(userCfg({ a: { max: 'trash', cap: 'read_write' } }), { [PF]: raw });
    expect(r.approval).toBe('never_approved');
    const e = r.active.get('a')!;
    expect(e.effective).toBe('read');
    expect(e.requested).toBe('write');
    expect(e.notes.join()).toMatch(/미승인/);
  });

  it('hash changed after approval → downgraded', () => {
    const raw = project({ a: { perm: 'write' } });
    const cfg = approved(userCfg({ a: { max: 'trash', cap: 'read_write' } }), raw);
    const changed = project({ a: { perm: 'trash' } });
    const r = run(cfg, { [PF]: changed });
    expect(r.approval).toBe('changed');
    expect(r.active.get('a')!.effective).toBe('read');
    expect(r.active.get('a')!.notes.join()).toMatch(/바뀜/);
  });

  it('read-only request does not need approval', () => {
    const raw = project({ a: { perm: 'read' } });
    const r = run(userCfg({ a: { max: 'trash', cap: 'read_write' } }), { [PF]: raw });
    expect(r.active.get('a')!.effective).toBe('read');
    expect(r.active.get('a')!.notes).toEqual([]);
  });

  it('project cannot widen beyond user ceiling', () => {
    const raw = project({ a: { perm: 'trash' } });
    const r = run(approved(userCfg({ a: { max: 'write', cap: 'read_write' } }), raw), { [PF]: raw });
    expect(r.active.get('a')!.effective).toBe('write');
  });

  it('declared read capability caps at read', () => {
    const raw = project({ a: { perm: 'write' } });
    const r = run(approved(userCfg({ a: { max: 'trash', cap: 'read' } }), raw), { [PF]: raw });
    expect(r.active.get('a')!.effective).toBe('read');
  });

  it('aliases not listed in the project are not exposed', () => {
    const raw = project({ a: { perm: 'read' } });
    const r = run(userCfg({ a: { max: 'read', cap: 'read' }, b: { id: WS_B, max: 'read', cap: 'read' } }), { [PF]: raw });
    expect([...r.active.keys()]).toEqual(['a']);
  });

  it('alias in project but not in user config → inactive', () => {
    const raw = project({ a: { perm: 'read' }, ghost: { id: WS_B, perm: 'write' } });
    const r = run(userCfg({ a: { max: 'read', cap: 'read' } }), { [PF]: raw });
    expect(r.inactive).toEqual([expect.objectContaining({ alias: 'ghost', code: 'NOT_IN_USER_CONFIG' })]);
  });

  it('workspace_id mismatch between project and user config → inactive', () => {
    const raw = project({ a: { id: WS_B, perm: 'read' } });
    const r = run(userCfg({ a: { max: 'read', cap: 'read' } }), { [PF]: raw });
    expect(r.active.size).toBe(0);
    expect(r.inactive[0]!.code).toBe('WORKSPACE_MISMATCH');
  });

  it('workspace_id comparison ignores dashes and case', () => {
    const raw = project({ a: { id: WS_A.replace(/-/g, '').toUpperCase(), perm: 'read' } });
    const r = run(userCfg({ a: { max: 'read', cap: 'read' } }), { [PF]: raw });
    expect(r.active.has('a')).toBe(true);
  });

  it('default missing from workspaces → POLICY_INVALID', () => {
    const raw = JSON.stringify({ version: 1, default: 'zzz', workspaces: { a: { workspace_id: WS_A, permission: 'read' } } });
    const r = run(userCfg({ a: { max: 'read', cap: 'read' } }), { [PF]: raw });
    expect(r.error?.code).toBe('POLICY_INVALID');
    expect(r.error?.message).toMatch(/default/);
  });

  it('broken JSON → POLICY_INVALID', () => {
    const r = run(userCfg({}), { [PF]: '{not json' });
    expect(r.error?.code).toBe('POLICY_INVALID');
  });

  it('unknown permission value → POLICY_INVALID', () => {
    const raw = JSON.stringify({ version: 1, default: 'a', workspaces: { a: { workspace_id: WS_A, permission: 'admin' } } });
    expect(run(userCfg({}), { [PF]: raw }).error?.code).toBe('POLICY_INVALID');
  });

  it('wrong version → POLICY_INVALID', () => {
    const raw = JSON.stringify({ version: 2, default: 'a', workspaces: { a: { workspace_id: WS_A, permission: 'read' } } });
    expect(run(userCfg({}), { [PF]: raw }).error?.code).toBe('POLICY_INVALID');
  });

  it('first file only: nested file wins, parent ignored', () => {
    const inner = '/home/u/proj/pkg/.notion-gate.json';
    const outer = project({ a: { perm: 'write' } });
    const innerRaw = project({ a: { perm: 'read' } });
    const r = run(userCfg({ a: { max: 'write', cap: 'read_write' } }), { [PF]: outer, [inner]: innerRaw }, { cwd: '/home/u/proj/pkg/src' });
    expect(r.projectFile).toBe(inner);
  });

  it('stops at git root: file above repo is ignored', () => {
    const above = '/home/u/.notion-gate.json';
    const r = run(userCfg({ a: { max: 'read', cap: 'read' } }), { [above]: project({ a: { perm: 'write' } }) });
    expect(r.projectFile).toBeUndefined();
  });

  it('CLAUDE_PROJECT_DIR overrides cwd', () => {
    const other = '/home/u/other/.notion-gate.json';
    const r = resolve({
      env: { CLAUDE_PROJECT_DIR: '/home/u/other' },
      cwd: '/home/u/proj',
      platform: 'linux',
      home: '/home/u',
      userCfg: userCfg({ a: { max: 'read', cap: 'read' } }),
      fs: vfs({ [other]: project({ a: { perm: 'read' } }) }),
    });
    expect(r.start.kind).toBe('env');
    expect(r.projectFile).toBe(other);
  });

  it('roots used when no env', () => {
    const r = run(userCfg({ a: { max: 'read', cap: 'read' } }), { [PF]: project({ a: { perm: 'read' } }) }, { roots: ['file:///home/u/proj'], cwd: '/' });
    expect(r.start.kind).toBe('roots');
    expect(r.projectFile).toBe(PF);
  });

  it('write_parents normalized to compact ids', () => {
    const raw = project({ a: { perm: 'write', parents: ['33333333-3333-4333-8333-333333333333'] } });
    const r = run(approved(userCfg({ a: { max: 'write', cap: 'read_write' } }), raw), { [PF]: raw });
    expect(r.active.get('a')!.write_parents).toEqual(['33333333333343338333333333333333']);
  });

  it('approval is keyed by normalized path (windows case-insensitive)', () => {
    const winPf = 'C:\\Work\\Proj\\.notion-gate.json';
    const raw = project({ a: { perm: 'write' } });
    const cfg = withApproval(userCfg({ a: { max: 'write', cap: 'read_write' } }), 'c:\\work\\proj\\.notion-gate.json', sha256(raw), new Date());
    const r = resolve({
      env: {},
      cwd: 'C:\\WORK\\PROJ\\src',
      platform: 'win32',
      home: 'C:\\Users\\U',
      userCfg: cfg,
      fs: {
        exists: (p) => p.toLowerCase() === winPf.toLowerCase(),
        realpath: (p) => p,
        readFile: () => raw,
      },
    });
    expect(r.approval).toBe('approved');
    expect(r.active.get('a')!.effective).toBe('write');
  });
});
