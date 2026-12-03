// 프로젝트 감지: 시작 디렉터리를 정하고, 위로 올라가며 `.notion-gate.json`을 찾는다.
import { fileUriToPath, normalizeKey, pathFor, type Env, type Platform } from './paths.js';

export const PROJECT_FILE = '.notion-gate.json';

export type StartKind = 'env' | 'roots' | 'cwd';
export interface StartDir {
  kind: StartKind;
  dir: string;
}

/** 시작 디렉터리: CLAUDE_PROJECT_DIR → MCP roots 첫 file:// 항목 → cwd. */
export function startDir(env: Env, roots: string[] | undefined, cwd: string, platform: Platform): StartDir {
  if (env.CLAUDE_PROJECT_DIR) return { kind: 'env', dir: env.CLAUDE_PROJECT_DIR };
  for (const r of roots ?? []) {
    const p = fileUriToPath(r, platform);
    if (p) return { kind: 'roots', dir: p };
  }
  return { kind: 'cwd', dir: cwd };
}

export interface FsProbe {
  exists(p: string): boolean;
  realpath(p: string): string;
}

/**
 * 시작 디렉터리에서 위로 올라가며 처음 찾은 `.notion-gate.json` 하나만 돌려준다(병합 없음).
 * 멈추는 곳: `.git`이 있는 디렉터리(그 디렉터리까지는 본다), 홈 디렉터리(홈 자체는 보지 않는다),
 * 파일시스템 루트(보지 않는다). 홈·루트에 둔 파일이 모든 프로젝트에 적용되는 사고를 막기 위해서다.
 */
export function findProjectFile(
  start: string,
  opts: { platform: Platform; home: string; fs: FsProbe },
): string | undefined {
  const p = pathFor(opts.platform);
  let dir: string;
  try {
    dir = opts.fs.realpath(p.resolve(start));
  } catch {
    dir = p.resolve(start);
  }
  let home = opts.home;
  try {
    home = opts.fs.realpath(opts.home);
  } catch {
    // 홈을 풀 수 없으면 받은 값 그대로 비교한다
  }
  const homeKey = normalizeKey(home, opts.platform);
  for (;;) {
    const key = normalizeKey(dir, opts.platform);
    const parent = p.dirname(dir);
    const isRoot = normalizeKey(parent, opts.platform) === key;
    if (key === homeKey || isRoot) return undefined;
    const candidate = p.join(dir, PROJECT_FILE);
    if (opts.fs.exists(candidate)) return candidate;
    if (opts.fs.exists(p.join(dir, '.git'))) return undefined;
    dir = parent;
  }
}
