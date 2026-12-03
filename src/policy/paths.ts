// 사용자 설정·상태 디렉터리와 경로 정규화. env-paths를 쓰지 않고 규칙을 직접 구현한다.
// 모든 함수는 env·platform·home을 인자로 받아 테스트에서 실제 사용자 홈을 건드리지 않게 한다.
import path from 'node:path';

export type Platform = 'win32' | 'darwin' | 'linux' | string;
export type Env = Record<string, string | undefined>;

export function pathFor(platform: Platform): path.PlatformPath {
  return platform === 'win32' ? path.win32 : path.posix;
}

const APP = 'notion-gate';

/** 사용자 설정 디렉터리. 우선순위: NOTION_GATE_CONFIG_DIR → OS 규칙. */
export function configDir(env: Env, platform: Platform, home: string): string {
  const p = pathFor(platform);
  if (env.NOTION_GATE_CONFIG_DIR) return p.resolve(env.NOTION_GATE_CONFIG_DIR);
  if (platform === 'win32') {
    const base = env.APPDATA || p.join(home, 'AppData', 'Roaming');
    return p.join(base, APP);
  }
  // macOS도 XDG 규칙(~/.config)을 쓴다. CLI 도구에서 흔한 관례이며 경로를 문서화하기 쉽다.
  const base = env.XDG_CONFIG_HOME && p.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : p.join(home, '.config');
  return p.join(base, APP);
}

/** 상태(감사 로그) 디렉터리. 우선순위: NOTION_GATE_STATE_DIR → OS 규칙. */
export function stateDir(env: Env, platform: Platform, home: string): string {
  const p = pathFor(platform);
  if (env.NOTION_GATE_STATE_DIR) return p.resolve(env.NOTION_GATE_STATE_DIR);
  if (platform === 'win32') {
    const base = env.LOCALAPPDATA || p.join(home, 'AppData', 'Local');
    return p.join(base, APP);
  }
  const base = env.XDG_STATE_HOME && p.isAbsolute(env.XDG_STATE_HOME) ? env.XDG_STATE_HOME : p.join(home, '.local', 'state');
  return p.join(base, APP);
}

/**
 * 비교용 경로 키. 윈도우는 대소문자를 무시하므로 소문자로, 구분자는 `\`로 통일하고
 * 드라이브 루트(`C:\`)와 UNC 루트(`\\server\share\`)를 제외하면 끝 구분자를 뗀다.
 */
export function normalizeKey(input: string, platform: Platform): string {
  const p = pathFor(platform);
  let out = p.normalize(input);
  if (platform === 'win32') {
    out = out.replace(/\//g, '\\');
    const root = p.parse(out).root;
    if (out.length > root.length) out = out.replace(/\\+$/, '');
    return out.toLowerCase();
  }
  if (out.length > 1) out = out.replace(/\/+$/, '');
  return out;
}

/** file:// URI → 로컬 경로. 윈도우 드라이브(`file:///C:/x`)와 UNC(`file://server/share`)를 처리한다. */
export function fileUriToPath(uri: string, platform: Platform): string | undefined {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'file:') return undefined;
  const pathname = decodeURIComponent(url.pathname);
  if (platform === 'win32') {
    if (url.hostname) return `\\\\${url.hostname}${pathname.replace(/\//g, '\\')}`;
    const m = /^\/([A-Za-z]:)(\/.*)?$/.exec(pathname);
    if (m) return `${m[1]}${(m[2] ?? '\\').replace(/\//g, '\\')}`;
    return pathname.replace(/\//g, '\\');
  }
  if (url.hostname && url.hostname !== 'localhost') return undefined;
  return pathname;
}
