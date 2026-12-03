// 사용자 설정 파일(config.json) 읽기·쓰기. 경로는 paths.configDir로 정한다.
import fs from 'node:fs';
import path from 'node:path';
import { emptyUserConfig, UserConfigSchema, type UserConfig } from './schema.js';

export const CONFIG_FILE = 'config.json';

export function configPath(dir: string): string {
  return path.join(dir, CONFIG_FILE);
}

export function loadUserConfig(dir: string): UserConfig {
  const file = configPath(dir);
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return emptyUserConfig();
    throw e;
  }
  const parsed = UserConfigSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new Error(
      `사용자 설정(${file})이 올바르지 않다: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    );
  }
  return parsed.data;
}

/** 임시 파일에 쓰고 rename한다. 디렉터리 0700, 파일 0600(윈도우에서는 모드가 무의미). */
export function writeFileAtomic(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function saveUserConfig(dir: string, cfg: UserConfig): void {
  UserConfigSchema.parse(cfg);
  writeFileAtomic(configPath(dir), `${JSON.stringify(cfg, null, 2)}\n`);
}
