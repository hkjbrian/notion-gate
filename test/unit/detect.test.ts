import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findProjectFile, PROJECT_FILE, startDir } from '../../src/policy/detect.js';
import { tmpDir } from '../fixtures/tmp.js';

const realFs = { exists: fs.existsSync, realpath: (p: string) => fs.realpathSync(p) };

describe('startDir', () => {
  it('CLAUDE_PROJECT_DIR first', () => {
    expect(startDir({ CLAUDE_PROJECT_DIR: '/p' }, ['file:///r'], '/c', 'linux')).toEqual({ kind: 'env', dir: '/p' });
  });
  it('roots second (first file uri)', () => {
    expect(startDir({}, ['https://x', 'file:///r/a'], '/c', 'linux')).toEqual({ kind: 'roots', dir: '/r/a' });
  });
  it('cwd last', () => {
    expect(startDir({}, undefined, '/c', 'linux')).toEqual({ kind: 'cwd', dir: '/c' });
  });
});

describe('findProjectFile (real temp fs)', () => {
  const setup = () => {
    const home = tmpDir();
    const repo = path.join(home, 'work', 'repo');
    const deep = path.join(repo, 'packages', 'app', 'src');
    fs.mkdirSync(deep, { recursive: true });
    return { home, repo, deep };
  };

  it('finds the nearest file walking up', () => {
    const { home, repo, deep } = setup();
    fs.writeFileSync(path.join(repo, PROJECT_FILE), '{}');
    expect(findProjectFile(deep, { platform: process.platform, home, fs: realFs })).toBe(path.join(repo, PROJECT_FILE));
  });

  it.skipIf(process.platform === 'win32')('stops at home even when home is given as a symlink', () => {
    const { home, deep } = setup();
    fs.writeFileSync(path.join(home, PROJECT_FILE), '{}');
    const link = path.join(tmpDir(), 'home-link');
    fs.symlinkSync(home, link);
    expect(findProjectFile(deep, { platform: process.platform, home: link, fs: realFs })).toBeUndefined();
  });

  it('only the first file (no merge): nested file wins', () => {
    const { home, repo, deep } = setup();
    fs.writeFileSync(path.join(repo, PROJECT_FILE), '{}');
    const inner = path.join(repo, 'packages', 'app');
    fs.writeFileSync(path.join(inner, PROJECT_FILE), '{}');
    expect(findProjectFile(deep, { platform: process.platform, home, fs: realFs })).toBe(path.join(inner, PROJECT_FILE));
  });

  it('stops at .git directory (does not look above the repo)', () => {
    const { home, repo, deep } = setup();
    fs.mkdirSync(path.join(repo, '.git'));
    fs.writeFileSync(path.join(home, 'work', PROJECT_FILE), '{}');
    expect(findProjectFile(deep, { platform: process.platform, home, fs: realFs })).toBeUndefined();
  });

  it('a file next to .git is still found', () => {
    const { home, repo, deep } = setup();
    fs.mkdirSync(path.join(repo, '.git'));
    fs.writeFileSync(path.join(repo, PROJECT_FILE), '{}');
    expect(findProjectFile(deep, { platform: process.platform, home, fs: realFs })).toBe(path.join(repo, PROJECT_FILE));
  });

  it('stops at home and ignores a file in home itself', () => {
    const { home, deep } = setup();
    fs.writeFileSync(path.join(home, PROJECT_FILE), '{}');
    expect(findProjectFile(deep, { platform: process.platform, home, fs: realFs })).toBeUndefined();
  });

  it('directories with spaces', () => {
    const home = tmpDir();
    const d = path.join(home, 'my proj', 'sub dir');
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(home, 'my proj', PROJECT_FILE), '{}');
    expect(findProjectFile(d, { platform: process.platform, home, fs: realFs })).toBe(path.join(home, 'my proj', PROJECT_FILE));
  });
});

describe('findProjectFile (fake windows fs)', () => {
  const files = new Set(['c:\\work\\repo\\.notion-gate.json']);
  const fakeFs = { exists: (p: string) => files.has(p.toLowerCase()), realpath: (p: string) => p };
  it('case-insensitive home comparison and drive root stop', () => {
    expect(findProjectFile('C:\\Work\\Repo\\src', { platform: 'win32', home: 'C:\\Users\\U', fs: fakeFs })).toBe(
      'C:\\Work\\Repo\\.notion-gate.json',
    );
    expect(findProjectFile('D:\\other', { platform: 'win32', home: 'C:\\Users\\U', fs: fakeFs })).toBeUndefined();
  });
  it('home compared case-insensitively', () => {
    const f = { exists: (p: string) => p.toLowerCase() === 'c:\\users\\u\\.notion-gate.json', realpath: (p: string) => p };
    expect(findProjectFile('C:\\USERS\\U\\proj', { platform: 'win32', home: 'c:\\users\\u', fs: f })).toBeUndefined();
  });
  it('UNC path walks up to share root and stops', () => {
    const f = { exists: (p: string) => p === '\\\\srv\\share\\team\\.notion-gate.json', realpath: (p: string) => p };
    expect(findProjectFile('\\\\srv\\share\\team\\a', { platform: 'win32', home: 'C:\\Users\\U', fs: f })).toBe(
      '\\\\srv\\share\\team\\.notion-gate.json',
    );
    expect(findProjectFile('\\\\srv\\share\\x', { platform: 'win32', home: 'C:\\Users\\U', fs: { exists: () => false, realpath: (p: string) => p } })).toBeUndefined();
  });
});
