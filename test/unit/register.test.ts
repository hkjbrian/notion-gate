import { describe, expect, it } from 'vitest';
import type { CliIO } from '../../src/cli/io.js';
import { formatCommand, registerWithClaude, registrationArgs, serverCommand, type ClaudeCli, stableNodePath } from '../../src/cli/register.js';

const global_ = { nodePath: '/usr/bin/node', binPath: '/usr/lib/node_modules/notion-gate/dist/bin.js', version: '1.2.3' };
const npx = { ...global_, binPath: '/home/u/.npm/_npx/abc123/node_modules/notion-gate/dist/bin.js' };
const winNpx = { ...global_, binPath: 'C:\\Users\\u\\AppData\\Local\\npm-cache\\_npx\\abc\\node_modules\\notion-gate\\dist\\bin.js' };
const spaced = { nodePath: 'C:\\Program Files\\nodejs\\node.exe', binPath: 'C:\\My Tools\\notion-gate\\dist\\bin.js', version: '1.2.3' };

describe('serverCommand', () => {
  it('uses the installed files when not run through npx', () => {
    expect(serverCommand(global_, 'linux')).toEqual([global_.nodePath, global_.binPath]);
  });
  it('registers a pinned npx command when run through npx', () => {
    expect(serverCommand(npx, 'darwin')).toEqual(['npx', '-y', 'notion-gate@1.2.3']);
    expect(serverCommand(winNpx, 'win32')).toEqual(['cmd', '/c', 'npx', '-y', 'notion-gate@1.2.3']);
  });
  it('keeps paths with spaces as single arguments and quotes them for display', () => {
    expect(registrationArgs(spaced, 'win32')).toEqual(['mcp', 'add', '--scope', 'user', 'notion-gate', '--', spaced.nodePath, spaced.binPath]);
    expect(formatCommand(registrationArgs(spaced, 'win32'))).toBe(
      'claude mcp add --scope user notion-gate -- "C:\\Program Files\\nodejs\\node.exe" "C:\\My Tools\\notion-gate\\dist\\bin.js"',
    );
  });
});

function io(answer = '') {
  const out: string[] = [];
  const x: CliIO & { all(): string } = {
    all: () => out.join('\n'),
    out: (s) => void out.push(s),
    err: (s) => void out.push(s),
    isTTY: true,
    prompt: async (q) => (out.push(q), answer),
    promptHidden: async () => '',
  };
  return x;
}

function cli(over: Partial<ClaudeCli> = {}) {
  const runs: string[][] = [];
  const x: ClaudeCli = { available: () => true, isRegistered: () => false, run: (a) => (runs.push(a), { ok: true, output: '' }), ...over };
  return { x, runs };
}

describe('registerWithClaude', () => {
  const command = 'claude mcp add --scope user notion-gate -- /usr/bin/node';

  it('only prints the command when claude is not available', async () => {
    const c = cli({ available: () => false });
    const i = io('y');
    expect(await registerWithClaude(i, c.x, global_, 'linux')).toBe(0);
    expect(c.runs).toEqual([]);
    expect(i.all()).toContain(command);
  });
  it('leaves an existing registration alone', async () => {
    const c = cli({ isRegistered: () => true });
    const i = io('y');
    expect(await registerWithClaude(i, c.x, global_, 'linux')).toBe(0);
    expect(c.runs).toEqual([]);
    expect(i.all()).toContain('claude mcp remove notion-gate -s user');
  });
  it('does nothing unless the answer is y', async () => {
    const c = cli();
    const i = io('');
    expect(await registerWithClaude(i, c.x, global_, 'linux')).toBe(0);
    expect(c.runs).toEqual([]);
    expect(i.all()).toContain(command);
  });
  it('runs exactly the shown arguments on y', async () => {
    const c = cli();
    expect(await registerWithClaude(io('y'), c.x, global_, 'linux')).toBe(0);
    expect(c.runs).toEqual([registrationArgs(global_, 'linux')]);
  });
  it('reports a failed registration with the output and the command', async () => {
    const c = cli({ run: () => ({ ok: false, output: 'permission denied' }) });
    const i = io('y');
    expect(await registerWithClaude(i, c.x, global_, 'linux')).toBe(1);
    expect(i.all()).toContain('permission denied');
    expect(i.all()).toContain(command);
  });
});

describe('stableNodePath', () => {
  const cellar = '/opt/homebrew/Cellar/node/25.9.0_1/bin/node';
  const links = (m: Record<string, string>) => (p: string) => {
    if (p in m) return m[p]!;
    throw new Error('ENOENT');
  };

  it.each([
    [cellar, '/opt/homebrew/opt/node/bin/node'],
    ['/usr/local/Cellar/node@22/22.1.0/bin/node', '/usr/local/opt/node@22/bin/node'],
  ])('uses the upgrade-safe Homebrew link for %s', (exec, opt) => {
    expect(stableNodePath(exec, links({ [exec]: exec, [opt]: exec }))).toBe(opt);
  });

  it('keeps the original path when the link is missing or points elsewhere', () => {
    expect(stableNodePath(cellar, links({ [cellar]: cellar }))).toBe(cellar);
    expect(stableNodePath(cellar, links({ [cellar]: cellar, '/opt/homebrew/opt/node/bin/node': '/other/node' }))).toBe(cellar);
  });

  it('leaves non-Homebrew paths alone', () => {
    const nvm = '/Users/u/.nvm/versions/node/v22.0.0/bin/node';
    expect(stableNodePath(nvm, links({}))).toBe(nvm);
  });
});
