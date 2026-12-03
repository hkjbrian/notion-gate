// stderr 전용 로거. stdout은 MCP 프레임 전용이므로 이 파일 밖에서도 console.log를 쓰지 않는다.
import { redact } from './redact.js';

export type Level = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface Logger {
  debug(msg: string): void;
  info(msg: string): void;
  warn(msg: string): void;
  error(msg: string): void;
}

export function createLogger(
  write: (s: string) => void = (s) => process.stderr.write(s),
  level: Level = (process.env.NOTION_GATE_LOG_LEVEL as Level) in ORDER
    ? (process.env.NOTION_GATE_LOG_LEVEL as Level)
    : 'info',
): Logger {
  const emit = (l: Level, msg: string) => {
    if (ORDER[l] < ORDER[level]) return;
    write(`[notion-gate] ${l}: ${redact(msg)}\n`);
  };
  return {
    debug: (m) => emit('debug', m),
    info: (m) => emit('info', m),
    warn: (m) => emit('warn', m),
    error: (m) => emit('error', m),
  };
}

export const log = createLogger();
