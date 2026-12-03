import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { envVarName, keyringHint, SecretStore, SECRETS_FILE, type KeyringFactory } from '../../src/secrets/store.js';
import { FAKE_TOKEN, FAKE_TOKEN_2 } from '../fixtures/fake.js';
import { tmpDir } from '../fixtures/tmp.js';

function memKeyring(): KeyringFactory & { data: Map<string, string> } {
  const data = new Map<string, string>();
  const f = ((service: string, account: string) => ({
    getPassword: () => data.get(`${service}/${account}`) ?? null,
    setPassword: (v: string) => void data.set(`${service}/${account}`, v),
  })) as KeyringFactory & { data: Map<string, string> };
  f.data = data;
  return f;
}
const brokenKeyring: KeyringFactory = () => ({
  getPassword: () => {
    throw new Error('Platform secure storage failure: DBus error: org.freedesktop.DBus.Error.ServiceUnknown');
  },
  setPassword: () => {
    throw new Error('Platform secure storage failure: DBus error: org.freedesktop.DBus.Error.ServiceUnknown');
  },
});

const base = (o: Partial<ConstructorParameters<typeof SecretStore>[0]> = {}) =>
  new SecretStore({ configDir: tmpDir(), env: {}, platform: 'linux', allowFileSecrets: false, ...o });

describe('envVarName', () => {
  it.each([
    ['team', 'NOTION_GATE_TOKEN_TEAM'],
    ['my-team', 'NOTION_GATE_TOKEN_MY_TEAM'],
    ['a_b-2', 'NOTION_GATE_TOKEN_A_B_2'],
  ])('%s → %s', (a, e) => expect(envVarName(a)).toBe(e));
});

describe('SecretStore', () => {
  it('keyring first', () => {
    const k = memKeyring();
    k('notion-gate', 'team').setPassword(FAKE_TOKEN);
    const s = base({ keyring: k, env: { NOTION_GATE_TOKEN_TEAM: FAKE_TOKEN_2 } });
    expect(s.get('team').result).toEqual({ token: FAKE_TOKEN, source: 'keyring' });
  });
  it('env when keyring empty', () => {
    const s = base({ keyring: memKeyring(), env: { NOTION_GATE_TOKEN_MY_TEAM: FAKE_TOKEN_2 } });
    expect(s.get('my-team').result).toEqual({ token: FAKE_TOKEN_2, source: 'env' });
  });
  it('env when keyring broken (linux dbus) with hint in diagnostics', () => {
    const s = base({ keyring: brokenKeyring });
    const r = s.get('team');
    expect(r.result).toBeUndefined();
    expect(r.diagnostics.join(' ')).toMatch(/Secret Service/);
    expect(r.diagnostics.join(' ')).toMatch(/NOTION_GATE_TOKEN_TEAM/);
  });
  it('file fallback is off by default', () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, SECRETS_FILE), JSON.stringify({ team: FAKE_TOKEN }));
    const s = new SecretStore({ configDir: dir, env: {}, platform: 'linux', allowFileSecrets: false });
    expect(s.get('team').result).toBeUndefined();
    expect(s.get('team').diagnostics).toContain('파일 폴백 꺼짐');
  });
  it('file fallback when enabled', () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, SECRETS_FILE), JSON.stringify({ team: FAKE_TOKEN }));
    const s = new SecretStore({ configDir: dir, env: {}, platform: 'linux', allowFileSecrets: true });
    expect(s.get('team').result).toEqual({ token: FAKE_TOKEN, source: 'file' });
  });
  it('set → keyring', () => {
    const k = memKeyring();
    expect(base({ keyring: k }).set('team', FAKE_TOKEN)).toBe('keyring');
    expect(k.data.get('notion-gate/team')).toBe(FAKE_TOKEN);
  });
  it('set fails with guidance when keyring broken and file fallback off', () => {
    expect(() => base({ keyring: brokenKeyring }).set('team', FAKE_TOKEN)).toThrow(/NOTION_GATE_TOKEN_TEAM/);
  });
  it('set → file when enabled, mode 0600 on posix', () => {
    const dir = tmpDir();
    const s = new SecretStore({ configDir: dir, env: {}, platform: 'linux', allowFileSecrets: true, keyring: brokenKeyring });
    expect(s.set('team', FAKE_TOKEN)).toBe('file');
    const f = path.join(dir, SECRETS_FILE);
    expect(JSON.parse(fs.readFileSync(f, 'utf8')).team).toBe(FAKE_TOKEN);
    if (process.platform !== 'win32') expect(fs.statSync(f).mode & 0o777).toBe(0o600);
  });
  it('windows file fallback warns that 0600 is meaningless', () => {
    const warn = vi.fn();
    const s = new SecretStore({ configDir: tmpDir(), env: {}, platform: 'win32', allowFileSecrets: true, warn });
    s.set('team', FAKE_TOKEN);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/0600/));
  });
  it('keyringHint generic on non-linux', () => {
    expect(keyringHint(new Error('boom'), 'darwin', 'team')).not.toMatch(/Secret Service/);
  });
});
