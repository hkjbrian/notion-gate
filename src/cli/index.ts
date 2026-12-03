import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { HttpNotionClient } from '../notion/client.js';
import { resolveNow, resolvePaths, nodeFs } from '../runtime.js';
import { loadKeyring } from '../secrets/store.js';
import { AUDIT_FILE } from '../audit/log.js';
import path from 'node:path';
import { VERSION } from '../version.js';
import { approveCmd } from './approve.js';
import { parseArgs } from './args.js';
import { initCmd } from './init.js';
import { detectOs, installCommands, type TargetOs } from './install_mcp.js';
import { realIO, type CliIO } from './io.js';
import { realClaudeCli, stableNodePath } from './register.js';
import { setupCmd } from './setup.js';
import { whoamiCmd } from './whoami.js';

export const HELP = `notion-gate ${VERSION}
사용법:
  notion-gate                 MCP 서버(stdio)로 실행 (= notion-gate serve)
  notion-gate init            처음 설정: 토큰 저장 → 접근 확인 → Claude Code 등록
  notion-gate setup <별칭> [--max read|write|trash] [--cap read|read_write]
  notion-gate whoami [--json] [--verify-audit]
  notion-gate approve [경로]
  notion-gate install-mcp [--os auto|mac|linux|windows] [--version x.y.z]
`;

export async function runCli(argv: string[], io: CliIO = realIO(), env = process.env): Promise<number> {
  const [cmd, ...rest] = argv;
  const paths = resolvePaths(env);
  try {
    switch (cmd) {
      case 'init': {
        const keyring = await loadKeyring(env);
        return await initCmd(io, {
          configDir: paths.config,
          env,
          platform: process.platform,
          keyring,
          makeClient: (token) => new HttpNotionClient({ token }),
          home: os.homedir(),
          cwd: process.cwd(),
          fs: { ...nodeFs, createFile: (p, content) => fs.writeFileSync(p, content, { flag: 'wx' }) },
          claude: realClaudeCli(),
          self: { nodePath: stableNodePath(process.execPath, (p) => fs.realpathSync(p)), binPath: fileURLToPath(new URL('../bin.js', import.meta.url)), version: VERSION },
        });
      }
      case 'setup': {
        const p = parseArgs(rest);
        const keyring = await loadKeyring(env);
        return await setupCmd(p.positional[0], p.flags, io, {
          configDir: paths.config,
          env,
          platform: process.platform,
          keyring,
          makeClient: (token) => new HttpNotionClient({ token }),
        });
      }
      case 'whoami': {
        const p = parseArgs(rest, ['json', 'verify-audit']);
        const r = resolveNow(env, undefined, process.cwd(), paths);
        return whoamiCmd(r, p.flags, io, path.join(paths.state, AUDIT_FILE));
      }
      case 'approve': {
        const p = parseArgs(rest);
        return await approveCmd(path.resolve(p.positional[0] ?? process.cwd()), io, {
          configDir: paths.config,
          platform: process.platform,
          home: os.homedir(),
          fs: nodeFs,
          now: () => new Date(),
        });
      }
      case 'install-mcp': {
        const p = parseArgs(rest);
        const o = (p.flags.os ?? 'auto') as string;
        if (!['auto', 'mac', 'linux', 'windows'].includes(o)) return (io.err('--os는 auto|mac|linux|windows'), 2);
        const target: TargetOs = o === 'auto' ? detectOs(process.platform) : (o as TargetOs);
        const version = typeof p.flags.version === 'string' ? p.flags.version : VERSION;
        if (!/^\d+\.\d+\.\d+([-.+][0-9A-Za-z.-]+)?$/.test(version)) return (io.err('--version은 x.y.z 형식'), 2);
        io.out(installCommands(target, version));
        return 0;
      }
      case '--version':
      case 'version':
        io.out(VERSION);
        return 0;
      case 'help':
      case '--help':
      case '-h':
        io.out(HELP);
        return 0;
      default:
        io.err(`알 수 없는 명령: ${cmd}\n${HELP}`);
        return 2;
    }
  } catch (e) {
    io.err(`오류: ${(e as Error).message}`);
    return 1;
  }
}
