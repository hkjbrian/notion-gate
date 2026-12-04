import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { approveCmd } from '../../src/cli/approve.js';
import { parseArgs } from '../../src/cli/args.js';
import { runCli } from '../../src/cli/index.js';
import { installCommands } from '../../src/cli/install_mcp.js';
import type { CliIO } from '../../src/cli/io.js';
import { setupCmd } from '../../src/cli/setup.js';
import { loadUserConfig } from '../../src/policy/config.js';
import { normalizeKey } from '../../src/policy/paths.js';
import type { KeyringFactory } from '../../src/secrets/store.js';
import { VERSION } from '../../src/version.js';
import { FAKE_TOKEN, WS_A, WS_B } from '../fixtures/fake.js';
import { FakeClient } from '../fixtures/fakeClient.js';
import { tmpDir } from '../fixtures/tmp.js';

function io(opts: { tty?: boolean; answers?: string[]; hidden?: string } = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const answers = [...(opts.answers ?? [])];
  const x: CliIO & { out_: string[]; err_: string[]; asked: string[] } = {
    out_: out,
    err_: err,
    asked: [],
    out: (s) => void out.push(s),
    err: (s) => void err.push(s),
    isTTY: opts.tty ?? true,
    prompt: async (q) => (x.asked.push(q), answers.shift() ?? ''),
    promptHidden: async () => opts.hidden ?? '',
  };
  return x;
}

function memKeyring() {
  const data = new Map<string, string>();
  const f: KeyringFactory = (s, a) => ({ getPassword: () => data.get(`${s}/${a}`) ?? null, setPassword: (v) => void data.set(`${s}/${a}`, v) });
  return { f, data };
}

describe('parseArgs', () => {
  it('flags and positionals', () => {
    expect(parseArgs(['team', '--max', 'write', '--cap=read_write', '--json'], ['json'])).toEqual({
      positional: ['team'],
      flags: { max: 'write', cap: 'read_write', json: true },
    });
  });
});

describe('setup', () => {
  const deps = (k = memKeyring(), client = new FakeClient()) => ({
    configDir: tmpDir(),
    env: {},
    platform: 'linux',
    keyring: k.f,
    makeClient: () => client,
  });

  it('refuses without a TTY', async () => {
    const i = io({ tty: false });
    expect(await setupCmd('team', {}, i, deps())).toBe(2);
    expect(i.err_.join()).toMatch(/TTY/);
  });

  it('stores token in keyring and writes config (read default, no confirm)', async () => {
    const k = memKeyring();
    const d = deps(k);
    const i = io({ hidden: FAKE_TOKEN });
    expect(await setupCmd('team', {}, i, d)).toBe(0);
    expect(i.asked).toEqual([]);
    expect(k.data.get('notion-gate/team')).toBe(FAKE_TOKEN);
    expect(loadUserConfig(d.configDir).workspaces.team).toEqual({
      workspace_id: WS_A,
      workspace_name: 'Test WS',
      max_permission: 'read',
      declared_capability: 'read',
    });
    expect(i.out_.join()).not.toContain(FAKE_TOKEN);
  });

  it('asks y/N when --max above read; N aborts without saving', async () => {
    const k = memKeyring();
    const d = deps(k);
    const i = io({ hidden: FAKE_TOKEN, answers: ['n'] });
    expect(await setupCmd('team', { max: 'write', cap: 'read_write' }, i, d)).toBe(1);
    expect(k.data.size).toBe(0);
  });

  it('y accepts elevated ceiling', async () => {
    const d = deps();
    expect(await setupCmd('team', { max: 'trash', cap: 'read_write' }, io({ hidden: FAKE_TOKEN, answers: ['y'] }), d)).toBe(0);
    expect(loadUserConfig(d.configDir).workspaces.team!.max_permission).toBe('trash');
  });

  it('rejects user-owned (non-internal) tokens', async () => {
    const c = new FakeClient();
    c.meValue = { ...c.meValue, ownerType: 'user' };
    const i = io({ hidden: FAKE_TOKEN });
    expect(await setupCmd('team', {}, i, deps(memKeyring(), c))).toBe(1);
  });

  it('confirms before re-pointing alias to another workspace', async () => {
    const d = deps();
    await setupCmd('team', {}, io({ hidden: FAKE_TOKEN }), d);
    const c = new FakeClient();
    c.meValue = { ...c.meValue, workspaceId: WS_B };
    const i = io({ hidden: FAKE_TOKEN, answers: ['n'] });
    expect(await setupCmd('team', {}, i, { ...d, makeClient: () => c })).toBe(1);
    expect(loadUserConfig(d.configDir).workspaces.team!.workspace_id).toBe(WS_A);
  });

  it('invalid alias', async () => {
    expect(await setupCmd('Bad Alias', {}, io(), deps())).toBe(2);
  });
});

describe('approve', () => {
  const mk = () => {
    const root = tmpDir();
    const home = path.join(root, 'home');
    const proj = path.join(home, 'proj');
    fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
    const file = path.join(proj, '.notion-gate.json');
    fs.writeFileSync(file, JSON.stringify({ version: 1, default: 'team', workspaces: { team: { workspace_id: WS_A, permission: 'write' } } }));
    const configDir = path.join(root, 'cfg');
    const deps = {
      configDir,
      platform: process.platform,
      home,
      fs: { exists: fs.existsSync, realpath: (p: string) => fs.realpathSync(p), readFile: (p: string) => fs.readFileSync(p, 'utf8') },
      now: () => new Date('2026-01-01T00:00:00Z'),
    };
    return { proj, file, deps };
  };

  it('refuses without a TTY', async () => {
    const { proj, deps } = mk();
    expect(await approveCmd(proj, io({ tty: false }), deps)).toBe(2);
  });

  it('shows content and stores hash on y', async () => {
    const { proj, file, deps } = mk();
    const i = io({ answers: ['y'] });
    expect(await approveCmd(proj, i, deps)).toBe(0);
    expect(i.out_.join('\n')).toContain('"permission":"write"');
    const cfg = loadUserConfig(deps.configDir);
    expect(Object.keys(cfg.approvals)).toEqual([normalizeKey(file, process.platform)]);
  });

  it('stores the same absolute key when given a relative file path', async () => {
    const { file, deps } = mk();
    expect(await approveCmd(path.relative(process.cwd(), file), io({ answers: ['y'] }), deps)).toBe(0);
    expect(Object.keys(loadUserConfig(deps.configDir).approvals)).toEqual([normalizeKey(file, process.platform)]);
  });

  it('does nothing on N', async () => {
    const { proj, deps } = mk();
    expect(await approveCmd(proj, io({ answers: [''] }), deps)).toBe(1);
    expect(loadUserConfig(deps.configDir).approvals).toEqual({});
  });
});

describe('install-mcp output (snapshots per OS)', () => {
  it.each(['mac', 'linux', 'windows'] as const)('%s', (os) => {
    expect(installCommands(os, '1.2.3')).toMatchSnapshot();
  });
  it('windows variant uses cmd /c; others do not', () => {
    expect(installCommands('windows', '1.2.3')).toContain('cmd /c npx -y notion-gate@1.2.3');
    expect(installCommands('linux', '1.2.3')).not.toContain('cmd /c');
  });
  it.each(['mac', 'linux', 'windows'] as const)('%s: installs the pinned version from npm as the main path', (os) => {
    const active = installCommands(os, '1.2.3').split('\n').filter((l) => l && !l.startsWith('#'));
    expect(active[0]).toBe('npm install -g notion-gate@1.2.3');
    expect(active[1]).toBe(`claude mcp add --scope user notion-gate -- ${os === 'windows' ? 'cmd /c ' : ''}notion-gate`);
    expect(active).toHaveLength(2);
  });
  it('never offers an unpinned package name', () => {
    for (const os of ['mac', 'linux', 'windows'] as const) {
      expect(installCommands(os, '1.2.3')).not.toMatch(/(npm install -g|npx -y) notion-gate(?!@)\b(?!`)/);
    }
  });
  it('only prints, via runCli', async () => {
    const i = io();
    expect(await runCli(['install-mcp', '--os', 'linux'], i, { NOTION_GATE_CONFIG_DIR: tmpDir(), NOTION_GATE_STATE_DIR: tmpDir() })).toBe(0);
    expect(i.out_.join()).toContain(`notion-gate@${VERSION}`);
  });
  it('rejects bad --version', async () => {
    expect(await runCli(['install-mcp', '--version', '1; rm -rf /'], io(), { NOTION_GATE_CONFIG_DIR: tmpDir() })).toBe(2);
  });
});

describe('runCli init', () => {
  it('refuses without a TTY', async () => {
    const i = io({ tty: false });
    expect(await runCli(['init'], i, { NOTION_GATE_CONFIG_DIR: tmpDir(), NOTION_GATE_STATE_DIR: tmpDir(), NOTION_GATE_DISABLE_KEYRING: '1' })).toBe(2);
    expect(i.err_.join()).toContain('init은 터미널');
  });
  it('is listed in the help', async () => {
    const i = io();
    await runCli(['--help'], i, { NOTION_GATE_CONFIG_DIR: tmpDir() });
    expect(i.out_.join()).toContain('notion-gate init');
  });
});

describe('runCli whoami', () => {
  it('json output with injected dirs', async () => {
    const cfg = tmpDir();
    fs.writeFileSync(
      path.join(cfg, 'config.json'),
      JSON.stringify({ version: 1, workspaces: { team: { workspace_id: WS_A, max_permission: 'write', declared_capability: 'read_write' } }, approvals: {} }),
    );
    const i = io();
    const code = await runCli(['whoami', '--json', '--verify-audit'], i, { NOTION_GATE_CONFIG_DIR: cfg, NOTION_GATE_STATE_DIR: tmpDir(), CLAUDE_PROJECT_DIR: tmpDir() });
    expect(code).toBe(0);
    const j = JSON.parse(i.out_[0]!);
    expect(j.workspaces[0]).toMatchObject({ alias: 'team', effective: 'read', owner: 'workspace' });
    expect(i.out_[1]).toMatch(/체인 정상: 0건/);
  });
});
