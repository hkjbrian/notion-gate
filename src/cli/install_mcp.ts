// claude mcp add 명령을 출력만 한다. 사용자 설정을 직접 바꾸지 않는다.
import { VERSION } from '../version.js';

export type TargetOs = 'mac' | 'linux' | 'windows';

export function detectOs(platform: string): TargetOs {
  return platform === 'win32' ? 'windows' : platform === 'darwin' ? 'mac' : 'linux';
}

export function installCommands(os: TargetOs, version: string = VERSION): string {
  const pkg = `notion-gate@${version}`;
  const lines = [
    `# notion-gate ${version} — Claude Code에 user 범위로 등록하는 명령(직접 실행한다)`,
    '',
    '# 권장: 버전을 고정해 전역 설치한 뒤 등록',
    `npm install -g ${pkg}`,
    os === 'windows' ? 'claude mcp add --scope user notion-gate -- cmd /c notion-gate' : 'claude mcp add --scope user notion-gate -- notion-gate',
    '',
    '# 또는: 설치 없이 버전 고정 npx',
  ];
  if (os === 'windows') {
    lines.push(`claude mcp add --scope user notion-gate -- cmd /c npx -y ${pkg}`);
    lines.push('# 윈도우에서 npm 실행 파일은 .cmd 심(shim)이라 cmd /c로 감쌌다. Claude Code가 이 래퍼 없이도 실행하는지는 확인하지 못했다(docs/spike.md ⑨).');
    lines.push('# 연결이 안 되면 cmd /c 없이(`-- notion-gate`) 등록해 본다.');
  } else {
    lines.push(`claude mcp add --scope user notion-gate -- npx -y ${pkg}`);
  }
  lines.push('', '# 버전 없이 `npx -y notion-gate`로 등록하지 않는다(실행할 때마다 최신 코드를 받아 실행한다).');
  return lines.join('\n');
}
