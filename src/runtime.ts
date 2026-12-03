// 실제 환경(env·파일시스템·키링)에서 Runtime을 만든다. 테스트는 이 파일 대신 가짜 Runtime을 주입한다.
import fs from 'node:fs';
import os from 'node:os';
import { AuditLog } from './audit/log.js';
import { GateError } from './errors.js';
import { HttpNotionClient, type NotionClient } from './notion/client.js';
import { loadUserConfig } from './policy/config.js';
import { configDir, stateDir, type Env } from './policy/paths.js';
import { resolve, type Resolution } from './policy/resolve.js';
import { loadKeyring, SecretStore, type KeyringFactory } from './secrets/store.js';
import type { Runtime } from './tools/gate.js';
import type { Logger } from './util/log.js';

export interface Paths {
  config: string;
  state: string;
  home: string;
}

export function resolvePaths(env: Env = process.env, platform = process.platform, home = os.homedir()): Paths {
  return { config: configDir(env, platform, home), state: stateDir(env, platform, home), home };
}

export const nodeFs = {
  exists: (p: string) => fs.existsSync(p),
  realpath: (p: string) => fs.realpathSync.native(p),
  readFile: (p: string) => fs.readFileSync(p, 'utf8'),
};

export function resolveNow(env: Env, roots: string[] | undefined, cwd: string, paths: Paths): Resolution {
  return resolve({
    env,
    roots,
    cwd,
    platform: process.platform,
    home: paths.home,
    userCfg: loadUserConfig(paths.config),
    fs: nodeFs,
  });
}

export interface RealRuntimeOptions {
  env?: Env;
  logger: Logger;
  getRoots: () => Promise<string[] | undefined>;
  keyring?: KeyringFactory;
}

export async function createRealRuntime(o: RealRuntimeOptions): Promise<Runtime> {
  const env = o.env ?? process.env;
  const paths = resolvePaths(env);
  const keyring = o.keyring ?? (await loadKeyring(env));
  const clients = new Map<string, NotionClient>();
  return {
    logger: o.logger,
    audit: new AuditLog(paths.state),
    async resolvePolicy() {
      const roots = await o.getRoots();
      return resolveNow(env, roots, process.cwd(), paths);
    },
    clientFor(alias) {
      const cached = clients.get(alias);
      if (cached) return cached;
      const cfg = loadUserConfig(paths.config);
      const store = new SecretStore({
        configDir: paths.config,
        env,
        platform: process.platform,
        allowFileSecrets: cfg.allow_file_secrets === true,
        keyring,
        warn: (m) => o.logger.warn(m),
      });
      const { result, diagnostics } = store.get(alias);
      if (!result) {
        throw new GateError('TOKEN_MISSING', `"${alias}" 토큰이 없다(${diagnostics.join('; ')}). 터미널에서 notion-gate setup ${alias}를 실행한다.`);
      }
      const client = new HttpNotionClient({ token: result.token, logger: o.logger });
      clients.set(alias, client);
      return client;
    },
  };
}
