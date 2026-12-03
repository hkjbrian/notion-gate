// E2E: 빌드된 dist/bin.js를 자식 프로세스로 띄우고 SDK Client로 붙는다.
// 설정·상태 디렉터리는 임시 디렉터리, 토큰은 가짜 값, 키링은 끈다. 네트워크는 쓰지 않는다(whoami만 호출).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ListRootsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { FAKE_TOKEN, WS_A } from '../fixtures/fake.js';
import { tmpDir } from '../fixtures/tmp.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BIN = path.join(ROOT, 'dist', 'bin.js');

function env(projectDir: string, configDir: string, stateDir: string): Record<string, string> {
  return {
    PATH: process.env.PATH ?? '',
    SYSTEMROOT: process.env.SYSTEMROOT ?? '',
    NOTION_GATE_CONFIG_DIR: configDir,
    NOTION_GATE_STATE_DIR: stateDir,
    NOTION_GATE_DISABLE_KEYRING: '1',
    NOTION_GATE_TOKEN_TEAM: FAKE_TOKEN,
    NOTION_GATE_LOG_LEVEL: 'debug',
    CLAUDE_PROJECT_DIR: projectDir,
  };
}

function fixtureDirs() {
  const root = tmpDir();
  const configDir = path.join(root, 'config');
  const stateDir = path.join(root, 'state');
  const proj = path.join(root, 'proj');
  fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(
    path.join(configDir, 'config.json'),
    JSON.stringify({ version: 1, workspaces: { team: { workspace_id: WS_A, workspace_name: 'Test WS', max_permission: 'write', declared_capability: 'read_write' } }, approvals: {} }),
  );
  fs.writeFileSync(
    path.join(proj, '.notion-gate.json'),
    JSON.stringify({ version: 1, default: 'team', workspaces: { team: { workspace_id: WS_A, permission: 'write' } } }),
  );
  return { root, configDir, stateDir, proj };
}

beforeAll(() => {
  if (!fs.existsSync(BIN)) throw new Error('dist/bin.js가 없다. npm run build를 먼저 실행한다.');
});

describe('stdio E2E', () => {
  it('initialize → tools/list (8 tools + annotations) → whoami', async () => {
    const d = fixtureDirs();
    const transport = new StdioClientTransport({ command: process.execPath, args: [BIN], env: env(d.proj, d.configDir, d.stateDir), stderr: 'pipe' });
    let stderr = '';
    transport.stderr?.on('data', (b) => (stderr += String(b)));
    const client = new Client({ name: 'e2e', version: '0.0.0' });
    await client.connect(transport);

    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['append', 'create_page', 'fetch_page', 'query_data_source', 'search', 'trash_page', 'update_page', 'whoami'].sort(),
    );
    const ann = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
    expect(ann.search?.readOnlyHint).toBe(true);
    expect(ann.trash_page?.destructiveHint).toBe(true);
    expect(ann.update_page?.destructiveHint).toBe(true);
    expect(ann.create_page?.readOnlyHint).toBe(false);

    const r = (await client.callTool({ name: 'whoami', arguments: {} })) as { content: { text: string }[]; isError?: boolean };
    expect(r.isError).toBeFalsy();
    const t = r.content[0]!.text;
    expect(t).toContain('env:CLAUDE_PROJECT_DIR');
    expect(t).toContain(WS_A);
    expect(t).toMatch(/read\*/); // 미승인 → read 강등

    // 쓰기 도구는 미승인 프로젝트에서 네트워크 전에 막힌다.
    const w = (await client.callTool({ name: 'create_page', arguments: { parent: { page_id: WS_A }, title: 'x' } })) as {
      content: { text: string }[];
      isError?: boolean;
    };
    expect(w.isError).toBe(true);
    expect(w.content[0]!.text).toMatch(/^UNAPPROVED_PROJECT/);

    await client.close();
    expect(stderr).not.toContain(FAKE_TOKEN);
    // 거부도 감사 로그에 남는다.
    expect(fs.readFileSync(path.join(d.stateDir, 'audit.jsonl'), 'utf8')).toContain('"outcome":"denied"');
  });

  it('stdout carries only JSON-RPC frames', async () => {
    const d = fixtureDirs();
    const child = spawn(process.execPath, [BIN], { env: env(d.proj, d.configDir, d.stateDir), stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (b) => (out += String(b)));
    child.stderr.on('data', (b) => (err += String(b)));
    const send = (m: unknown) => child.stdin.write(`${JSON.stringify(m)}\n`);
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '0' } } });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'whoami', arguments: {} } });
    send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'search', arguments: { query: 'x', workspace: 'nope' } } });
    send({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'search', arguments: { page_size: 'bad' } } });
    const deadline = Date.now() + 10_000;
    // 응답 순서는 보장되지 않는다(동기 스키마 오류가 비동기 도구보다 먼저 올 수 있다). 1~5가 모두 올 때까지 기다린다.
    const allIn = () => [1, 2, 3, 4, 5].every((n) => out.includes(`"id":${n}}`) || out.includes(`"id":${n},`));
    while (Date.now() < deadline && !allIn()) await new Promise((r) => setTimeout(r, 50));
    child.stdin.end();
    child.kill();
    const lines = out.split('\n').filter((l) => l.length > 0);
    expect(lines.length).toBeGreaterThanOrEqual(5);
    const ids = new Set<number>();
    for (const l of lines) {
      const m = JSON.parse(l);
      expect(m.jsonrpc).toBe('2.0');
      ids.add(m.id);
    }
    expect([...ids].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(err).toContain('[notion-gate]'); // 로그는 stderr로
    expect(err).not.toContain(FAKE_TOKEN);
    expect(out).not.toContain(FAKE_TOKEN);
  });

  it('uses MCP roots when CLAUDE_PROJECT_DIR is absent', async () => {
    const d = fixtureDirs();
    const e = env(d.proj, d.configDir, d.stateDir);
    delete (e as Record<string, string | undefined>).CLAUDE_PROJECT_DIR;
    const transport = new StdioClientTransport({ command: process.execPath, args: [BIN], env: e, cwd: d.root, stderr: 'pipe' });
    const client = new Client({ name: 'e2e-roots', version: '0.0.0' }, { capabilities: { roots: {} } });
    client.setRequestHandler(ListRootsRequestSchema, async () => ({ roots: [{ uri: pathToFileURL(d.proj).href, name: 'proj' }] }));
    await client.connect(transport);
    const r = (await client.callTool({ name: 'whoami', arguments: {} })) as { content: { text: string }[] };
    expect(r.content[0]!.text).toContain('mcp:roots');
    expect(r.content[0]!.text).toContain(path.join(d.proj, '.notion-gate.json'));
    await client.close();
  });
});
