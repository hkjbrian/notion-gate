#!/usr/bin/env node
// 인자 없음 또는 serve → MCP 서버(stdout은 MCP 프레임 전용). 그 외 → CLI.
import { runCli } from './cli/index.js';
import { serve } from './server.js';
import { log } from './util/log.js';

const argv = process.argv.slice(2);
if (argv.length === 0 || argv[0] === 'serve') {
  serve().catch((e) => {
    log.error(`서버 시작 실패: ${(e as Error).message}`);
    process.exit(1);
  });
} else {
  runCli(argv).then((code) => process.exit(code));
}
