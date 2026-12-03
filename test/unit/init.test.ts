import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { initCmd, type InitDeps } from '../../src/cli/init.js';
import type { CliIO } from '../../src/cli/io.js';
import { GateError } from '../../src/errors.js';
import { loadUserConfig, saveUserConfig } from '../../src/policy/config.js';
import { emptyUserConfig } from '../../src/policy/schema.js';
import type { KeyringFactory } from '../../src/secrets/store.js';
import { FAKE_TOKEN, FAKE_TOKEN_2, PAGE_1, PARENT_OK, WS_A, WS_B } from '../fixtures/fake.js';
import { FakeClient, page } from '../fixtures/fakeClient.js';
import { tmpDir } from '../fixtures/tmp.js';

function io(opts: { tty?: boolean; answers?: string[]; hidden?: string[] } = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const answers = [...(opts.answers ?? [])];
  const hidden = [...(opts.hidden ?? [FAKE_TOKEN])];
  const asked: string[] = [];
  const hiddenAsked: string[] = [];
  const x: CliIO & { all(): string; asked: string[]; hiddenAsked: string[] } = {
    asked,
    hiddenAsked,
    all: () => [...out, ...err, ...asked, ...hiddenAsked].join('\n'),
    out: (s) => void out.push(s),
    err: (s) => void err.push(s),
    isTTY: opts.tty ?? true,
    prompt: async (q) => {
      asked.push(q);
      if (asked.length > 30) throw new Error('질문이 끝나지 않는다');
      return answers.shift() ?? '';
    },
    promptHidden: async (q) => (hiddenAsked.push(q), hidden.shift() ?? ''),
  };
  return x;
}

let keys: Map<string, string>;
let keyring: KeyringFactory;
let client: FakeClient;
let home: string;
let project: string;
let configDir: string;

beforeEach(() => {
  keys = new Map();
  keyring = (s, a) => ({ getPassword: () => keys.get(`${s}/${a}`) ?? null, setPassword: (v) => void keys.set(`${s}/${a}`, v) });
  client = new FakeClient();
  client.pages.set(PAGE_1, page(PAGE_1, 'Home', PARENT_OK));
  home = tmpDir('ng-home-');
  project = path.join(home, 'work', 'app');
  fs.mkdirSync(path.join(project, '.git'), { recursive: true });
  configDir = tmpDir('ng-cfg-');
});

function deps(over: Partial<InitDeps> = {}): InitDeps {
  return {
    configDir,
    env: {},
    platform: process.platform,
    keyring,
    makeClient: () => client,
    home,
    cwd: project,
    fs: {
      exists: (p) => fs.existsSync(p),
      realpath: (p) => fs.realpathSync.native(p),
      readFile: (p) => fs.readFileSync(p, 'utf8'),
      createFile: (p, c) => fs.writeFileSync(p, c, { flag: 'wx' }),
    },
    claude: { available: () => false, isRegistered: () => false, run: () => ({ ok: true, output: '' }) },
    self: { nodePath: '/usr/bin/node', binPath: '/opt/ng/dist/bin.js', version: '9.9.9' },
    ...over,
  };
}

function writePolicy(workspaces: Record<string, { workspace_id: string; permission: string }>, def = 'team') {
  fs.writeFileSync(path.join(project, '.notion-gate.json'), JSON.stringify({ version: 1, default: def, workspaces }));
}
const team = (permission = 'read') => ({ team: { workspace_id: WS_A, permission } });

describe('init with a project file', () => {
  it('refuses without a TTY and stores nothing', async () => {
    writePolicy(team());
    expect(await initCmd(io({ tty: false }), deps())).toBe(2);
    expect(keys.size).toBe(0);
  });

  it('stores the default alias as read/read', async () => {
    writePolicy(team());
    const i = io();
    expect(await initCmd(i, deps())).toBe(0);
    expect(keys.get('notion-gate/team')).toBe(FAKE_TOKEN);
    expect(loadUserConfig(configDir).workspaces.team).toMatchObject({ workspace_id: WS_A, max_permission: 'read', declared_capability: 'read' });
    expect(i.all()).not.toContain(FAKE_TOKEN);
  });

  it('finds the project file from a subdirectory', async () => {
    writePolicy(team());
    const sub = path.join(project, 'src', 'deep');
    fs.mkdirSync(sub, { recursive: true });
    expect(await initCmd(io(), deps({ cwd: sub }))).toBe(0);
    expect(keys.has('notion-gate/team')).toBe(true);
  });

  it('stores nothing when the token belongs to another workspace', async () => {
    writePolicy(team());
    client.meValue = { ...client.meValue, workspaceId: WS_B };
    const i = io();
    expect(await initCmd(i, deps())).toBe(1);
    expect(keys.size).toBe(0);
    expect(loadUserConfig(configDir).workspaces).toEqual({});
    expect(i.all()).toContain(WS_A);
  });

  it('rejects a token that is not an internal connection', async () => {
    writePolicy(team());
    client.meValue = { ...client.meValue, ownerType: 'user' };
    expect(await initCmd(io(), deps())).toBe(1);
    expect(keys.size).toBe(0);
  });

  it('stores nothing and never echoes the token when verification throws', async () => {
    writePolicy(team());
    client.me = async () => {
      throw new GateError('NOTION_401_unauthorized', `bad token ${FAKE_TOKEN}`);
    };
    const i = io();
    expect(await initCmd(i, deps())).toBe(1);
    expect(keys.size).toBe(0);
    expect(i.all()).not.toContain(FAKE_TOKEN);
  });

  it('does not ask again when already set up, and keeps a higher ceiling', async () => {
    writePolicy(team());
    const cfg = emptyUserConfig();
    cfg.workspaces.team = { workspace_id: WS_A, max_permission: 'write', declared_capability: 'read_write' };
    saveUserConfig(configDir, cfg);
    keys.set('notion-gate/team', FAKE_TOKEN);
    const i = io({ hidden: [] });
    expect(await initCmd(i, deps())).toBe(0);
    expect(i.hiddenAsked).toEqual([]);
    expect(loadUserConfig(configDir).workspaces.team).toMatchObject({ max_permission: 'write', declared_capability: 'read_write' });
  });

  it('asks for a new token when the stored one no longer works', async () => {
    writePolicy(team());
    const cfg = emptyUserConfig();
    cfg.workspaces.team = { workspace_id: WS_A, max_permission: 'read', declared_capability: 'read' };
    saveUserConfig(configDir, cfg);
    keys.set('notion-gate/team', FAKE_TOKEN);
    const revoked = new FakeClient();
    revoked.me = async () => {
      throw new GateError('NOTION_401_unauthorized', 'revoked');
    };
    const i = io({ hidden: [FAKE_TOKEN_2] });
    expect(await initCmd(i, deps({ makeClient: (t) => (t === FAKE_TOKEN ? revoked : client) }))).toBe(0);
    expect(i.hiddenAsked).toHaveLength(1);
    expect(keys.get('notion-gate/team')).toBe(FAKE_TOKEN_2);
  });

  it('does not raise the ceiling when the file asks for write, and says how to', async () => {
    writePolicy(team('write'));
    const i = io();
    expect(await initCmd(i, deps())).toBe(0);
    expect(loadUserConfig(configDir).workspaces.team).toMatchObject({ max_permission: 'read' });
    expect(i.all()).toContain('notion-gate setup team --max write --cap read_write');
    expect(i.all()).toContain('notion-gate approve');
  });

  it.each([
    ['y', true],
    ['', false],
  ])('sets up a second alias only when the answer is "%s"', async (answer, expected) => {
    writePolicy({ ...team(), docs: { workspace_id: WS_A, permission: 'read' } });
    const i = io({ answers: [answer], hidden: [FAKE_TOKEN, FAKE_TOKEN_2] });
    expect(await initCmd(i, deps())).toBe(0);
    expect(keys.has('notion-gate/docs')).toBe(expected);
  });

  it('changes nothing when the project file is invalid', async () => {
    fs.writeFileSync(path.join(project, '.notion-gate.json'), '{"version":1}');
    const i = io();
    expect(await initCmd(i, deps())).toBe(1);
    expect(i.hiddenAsked).toEqual([]);
    expect(keys.size).toBe(0);
  });
});

describe('init without a project file', () => {
  const file = () => path.join(project, '.notion-gate.json');

  it('defaults the alias to team and creates a read-only file at the git root on y', async () => {
    const sub = path.join(project, 'src');
    fs.mkdirSync(sub);
    const i = io({ answers: ['', 'y'] });
    expect(await initCmd(i, deps({ cwd: sub }))).toBe(0);
    expect(JSON.parse(fs.readFileSync(file(), 'utf8'))).toEqual({
      version: 1,
      default: 'team',
      workspaces: { team: { workspace_id: WS_A, permission: 'read' } },
    });
    expect(fs.readFileSync(file(), 'utf8')).not.toContain(FAKE_TOKEN);
  });

  it('creates no file when the answer is not y', async () => {
    expect(await initCmd(io({ answers: ['mine', 'n'] }), deps())).toBe(0);
    expect(keys.has('notion-gate/mine')).toBe(true);
    expect(fs.existsSync(file())).toBe(false);
  });

  it('never creates a file in the home directory', async () => {
    const i = io({ answers: ['', 'y'] });
    expect(await initCmd(i, deps({ cwd: home }))).toBe(0);
    expect(fs.existsSync(path.join(home, '.notion-gate.json'))).toBe(false);
  });

  it('rejects an invalid alias', async () => {
    const i = io({ answers: ['Bad Alias!'] });
    expect(await initCmd(i, deps())).toBe(2);
    expect(i.hiddenAsked).toEqual([]);
  });
});

describe('init access check', () => {
  it('explains how to connect pages and checks again on Enter', async () => {
    writePolicy(team());
    client.pages.clear();
    let searches = 0;
    client.search = async () => {
      searches++;
      return { results: searches < 2 ? [] : [page(PAGE_1, 'Home', PARENT_OK)], has_more: false, next_cursor: null };
    };
    const i = io({ answers: [''] });
    expect(await initCmd(i, deps())).toBe(0);
    expect(searches).toBe(2);
    expect(i.all()).toContain('Add connection');
  });

  it('lets the user skip with s', async () => {
    writePolicy(team());
    client.pages.clear();
    const i = io({ answers: ['s'] });
    expect(await initCmd(i, deps())).toBe(0);
    expect(client.calls.filter((c) => c.m === 'search')).toHaveLength(1);
  });

  it('warns and continues when the search itself fails', async () => {
    writePolicy(team());
    client.search = async () => {
      throw new GateError('NOTION_403_restricted_resource', 'no read');
    };
    const i = io();
    expect(await initCmd(i, deps())).toBe(0);
    expect(i.all()).toContain('NOTION_403_restricted_resource');
  });
});
