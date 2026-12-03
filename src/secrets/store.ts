// 토큰 보관: ① OS 키링(@napi-rs/keyring) → ② 환경변수 NOTION_GATE_TOKEN_<ALIAS> → ③ 명시적으로 켠 파일 폴백.
import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from '../policy/config.js';

export const SERVICE = 'notion-gate';
export const SECRETS_FILE = 'secrets.json';

/** 키링 항목 하나. 실제 구현은 @napi-rs/keyring의 Entry, 테스트는 메모리 모형. */
export interface KeyringEntry {
  getPassword(): string | null | undefined;
  setPassword(v: string): void;
}
export type KeyringFactory = (service: string, account: string) => KeyringEntry;

export type TokenSource = 'keyring' | 'env' | 'file';
export interface TokenResult {
  token: string;
  source: TokenSource;
}

export function envVarName(alias: string): string {
  return `NOTION_GATE_TOKEN_${alias.toUpperCase().replace(/[^A-Z0-9_]/g, '_')}`;
}

/** 리눅스에서 Secret Service/D-Bus가 없을 때 나오는 오류를 사람이 이해할 수 있는 안내로 바꾼다. */
export function keyringHint(err: unknown, platform: string, alias: string): string {
  const msg = err instanceof Error ? err.message : String(err);
  const base = `OS 키링을 쓸 수 없다(${msg}).`;
  const fallback = `대신 환경변수 ${envVarName(alias)}를 쓰거나, 사용자 설정에 "allow_file_secrets": true를 켜고 파일 폴백을 쓴다.`;
  if (platform === 'linux' && /dbus|secret.?service|org\.freedesktop|no such (interface|object)|platform secure storage/i.test(msg)) {
    return `${base} 리눅스에서는 Secret Service(gnome-keyring, KWallet 등)와 D-Bus 세션이 필요하다. ${fallback}`;
  }
  return `${base} ${fallback}`;
}

export interface SecretStoreOptions {
  configDir: string;
  env: Record<string, string | undefined>;
  platform: string;
  allowFileSecrets: boolean;
  /** undefined면 키링을 쓰지 않는다(NOTION_GATE_DISABLE_KEYRING=1, 테스트). */
  keyring?: KeyringFactory;
  warn?: (msg: string) => void;
}

export class SecretStore {
  constructor(private readonly o: SecretStoreOptions) {}

  private get file(): string {
    return path.join(this.o.configDir, SECRETS_FILE);
  }

  private readFile(): Record<string, string> {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8')) as Record<string, string>;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw new Error(`${this.file}를 읽지 못했다`);
    }
  }

  /** 토큰을 찾는다. 찾지 못하면 undefined와 함께 시도 내역(diagnostics)을 돌려준다. */
  get(alias: string): { result?: TokenResult; diagnostics: string[] } {
    const diagnostics: string[] = [];
    if (this.o.keyring) {
      try {
        const v = this.o.keyring(SERVICE, alias).getPassword();
        if (v) return { result: { token: v, source: 'keyring' }, diagnostics };
        diagnostics.push('키링에 없음');
      } catch (e) {
        diagnostics.push(keyringHint(e, this.o.platform, alias));
      }
    } else {
      diagnostics.push('키링 사용 안 함');
    }
    const envName = envVarName(alias);
    const fromEnv = this.o.env[envName];
    if (fromEnv) return { result: { token: fromEnv, source: 'env' }, diagnostics };
    diagnostics.push(`환경변수 ${envName} 없음`);
    if (this.o.allowFileSecrets) {
      const v = this.readFile()[alias];
      if (v) return { result: { token: v, source: 'file' }, diagnostics };
      diagnostics.push('파일 폴백에 없음');
    } else {
      diagnostics.push('파일 폴백 꺼짐');
    }
    return { diagnostics };
  }

  /** 키링에 저장. 실패하면 파일 폴백이 켜져 있을 때만 파일에 쓴다. 저장 위치를 돌려준다. */
  set(alias: string, token: string): TokenSource {
    let keyringErr: unknown;
    if (this.o.keyring) {
      try {
        this.o.keyring(SERVICE, alias).setPassword(token);
        return 'keyring';
      } catch (e) {
        keyringErr = e;
      }
    }
    if (!this.o.allowFileSecrets) {
      throw new Error(keyringErr ? keyringHint(keyringErr, this.o.platform, alias) : `키링을 쓸 수 없고 파일 폴백이 꺼져 있다. 환경변수 ${envVarName(alias)}를 쓴다.`);
    }
    if (this.o.platform === 'win32') {
      this.o.warn?.('윈도우에서는 파일 권한 0600이 적용되지 않는다. 파일 폴백 토큰은 사용자 프로필 ACL로만 보호된다.');
    }
    const data = this.readFile();
    data[alias] = token;
    writeFileAtomic(this.file, `${JSON.stringify(data, null, 2)}\n`);
    return 'file';
  }
}

/** @napi-rs/keyring을 지연 로드한다. 프리빌드가 없는 환경에서도 서버가 죽지 않게 한다. */
export async function loadKeyring(env: Record<string, string | undefined>): Promise<KeyringFactory | undefined> {
  if (env.NOTION_GATE_DISABLE_KEYRING === '1') return undefined;
  try {
    const mod = (await import('@napi-rs/keyring')) as { Entry: new (s: string, a: string) => KeyringEntry };
    return (service, account) => new mod.Entry(service, account);
  } catch {
    return undefined;
  }
}
