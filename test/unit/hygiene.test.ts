// 저장소 위생 검사: console.log 금지, 버전 일치, 금지 의존성, 비밀처럼 보이는 문자열 없음.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { VERSION } from '../../src/version.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKIP = new Set(['node_modules', 'dist', '.git', 'coverage']);

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

describe('hygiene', () => {
  it('no console.log/console.info in src (stdout is for MCP frames only)', () => {
    const offenders = walk(path.join(ROOT, 'src')).filter((f) => /console\.(log|info|debug)\s*\(/.test(fs.readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
  it('VERSION matches package.json', () => {
    expect(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version).toBe(VERSION);
  });
  it('does not depend on @notionhq/client', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    expect({ ...pkg.dependencies, ...pkg.devDependencies }).not.toHaveProperty('@notionhq/client');
  });
  it('no secret-looking strings in the repository', () => {
    const re = /ntn_[A-Za-z0-9]{10,}|secret_[A-Za-z0-9]{10,}/;
    const hits = walk(ROOT).filter((f) => !/\.(png|jpg|gif|ico)$/.test(f) && re.test(fs.readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
  it('no permanent-delete or content-replace endpoints in src', () => {
    const src = walk(path.join(ROOT, 'src')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    expect(src).not.toMatch(/['"`]DELETE['"`]/);
    expect(src).not.toMatch(/replace_content/);
  });
});
