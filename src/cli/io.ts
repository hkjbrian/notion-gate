// CLI 입출력. CLI는 MCP가 아니므로 stdout에 써도 되지만, console.log 대신 이 인터페이스로만 쓴다.
import readline from 'node:readline';

export interface CliIO {
  out(s: string): void;
  err(s: string): void;
  isTTY: boolean;
  prompt(q: string): Promise<string>;
  promptHidden(q: string): Promise<string>;
}

export async function confirm(io: CliIO, q: string): Promise<boolean> {
  const a = (await io.prompt(`${q} [y/N] `)).trim().toLowerCase();
  return a === 'y' || a === 'yes';
}

export function realIO(): CliIO {
  const stdin = process.stdin;
  return {
    out: (s) => process.stdout.write(s.endsWith('\n') ? s : `${s}\n`),
    err: (s) => process.stderr.write(s.endsWith('\n') ? s : `${s}\n`),
    isTTY: Boolean(stdin.isTTY && process.stdout.isTTY),
    prompt(q) {
      const rl = readline.createInterface({ input: stdin, output: process.stdout });
      return new Promise((res) => rl.question(q, (a) => (rl.close(), res(a))));
    },
    promptHidden(q) {
      // 입력을 화면에 그리지 않는다. 토큰이 터미널 스크롤백에 남지 않게 하기 위해서다.
      return new Promise((res, rej) => {
        process.stdout.write(q);
        let buf = '';
        const wasRaw = stdin.isRaw;
        stdin.setRawMode?.(true);
        stdin.resume();
        stdin.setEncoding('utf8');
        const onData = (chunk: string) => {
          for (const ch of chunk) {
            if (ch === '\r' || ch === '\n') {
              cleanup();
              process.stdout.write('\n');
              res(buf);
              return;
            }
            if (ch === '\u0003') {
              cleanup();
              process.stdout.write('\n');
              rej(new Error('취소됨'));
              return;
            }
            if (ch === '\u007f' || ch === '\b') buf = buf.slice(0, -1);
            else buf += ch;
          }
        };
        const cleanup = () => {
          stdin.off('data', onData);
          stdin.setRawMode?.(wasRaw ?? false);
          stdin.pause();
        };
        stdin.on('data', onData);
      });
    },
  };
}
