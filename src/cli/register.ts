// Claude Code에 서버를 등록한다. 사용자가 y로 답했을 때만 실행하고, 셸 없이 인자 배열로 부른다.
import { spawnSync } from 'node:child_process';
import { confirm, type CliIO } from './io.js';

export const SERVER_NAME = 'notion-gate';

export interface SelfInfo {
  nodePath: string;
  binPath: string;
  version: string;
}

export interface ClaudeCli {
  available(): boolean;
  isRegistered(name: string): boolean;
  run(args: string[]): { ok: boolean; output: string };
}

/** Homebrew의 execPath(Cellar/<버전>)는 node를 올리면 사라진다. 같은 실행 파일을 가리키는 opt 링크가 있으면 그것을 등록한다. */
export function stableNodePath(execPath: string, realpath: (p: string) => string): string {
  const m = /^(.*)\/Cellar\/(node(?:@\d+)?)\/[^/]+\/bin\/node$/.exec(execPath);
  if (!m) return execPath;
  const link = `${m[1]}/opt/${m[2]}/bin/node`;
  try {
    return realpath(link) === realpath(execPath) ? link : execPath;
  } catch {
    return execPath;
  }
}

/** npx로 실행 중이면 npm 캐시 경로는 언제든 지워질 수 있으므로 버전을 고정한 npx 명령을 등록한다. */
export function serverCommand(self: SelfInfo, platform: string): string[] {
  if (/[\\/]_npx[\\/]/.test(self.binPath)) {
    const npx = ['npx', '-y', `${SERVER_NAME}@${self.version}`];
    return platform === 'win32' ? ['cmd', '/c', ...npx] : npx;
  }
  return [self.nodePath, self.binPath];
}

export function registrationArgs(self: SelfInfo, platform: string): string[] {
  return ['mcp', 'add', '--scope', 'user', SERVER_NAME, '--', ...serverCommand(self, platform)];
}

/** 화면에 보여 주는 용도다. 실행은 인자 배열을 그대로 쓴다. */
export function formatCommand(args: string[]): string {
  return ['claude', ...args].map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(' ');
}

export async function registerWithClaude(io: CliIO, claude: ClaudeCli, self: SelfInfo, platform: string): Promise<number> {
  const args = registrationArgs(self, platform);
  const shown = formatCommand(args);
  if (!claude.available()) {
    io.out(`claude 명령을 찾지 못했다. Claude Code CLI가 있는 곳에서 아래 명령을 실행한다:\n  ${shown}`);
    return 0;
  }
  if (claude.isRegistered(SERVER_NAME)) {
    io.out(`${SERVER_NAME}는 이미 Claude Code에 등록돼 있어 건드리지 않는다. 바꾸려면:\n  claude mcp remove ${SERVER_NAME} -s user\n  ${shown}`);
    return 0;
  }
  io.out(`Claude Code에 등록할 명령:\n  ${shown}`);
  if (!(await confirm(io, '지금 실행할까?'))) {
    io.out('등록하지 않았다. 나중에 위 명령을 직접 실행한다.');
    return 0;
  }
  const r = claude.run(args);
  if (!r.ok) {
    io.err(`등록에 실패했다:\n${r.output.trim()}\n직접 실행해 본다:\n  ${shown}`);
    return 1;
  }
  io.out('등록했다. 프로젝트 폴더에서 새 세션을 열고 "notion-gate whoami"를 요청한다.');
  return 0;
}

export function realClaudeCli(): ClaudeCli {
  const call = (args: string[]) => spawnSync('claude', args, { encoding: 'utf8', timeout: 60_000 });
  return {
    available: () => call(['--version']).status === 0,
    isRegistered: (name) => call(['mcp', 'get', name]).status === 0,
    run(args) {
      const r = call(args);
      return { ok: r.status === 0, output: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? r.error.message : ''}` };
    },
  };
}
