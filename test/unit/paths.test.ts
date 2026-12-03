import { describe, expect, it } from 'vitest';
import { configDir, fileUriToPath, normalizeKey, stateDir } from '../../src/policy/paths.js';

describe('configDir/stateDir', () => {
  it('env override wins', () => {
    expect(configDir({ NOTION_GATE_CONFIG_DIR: '/tmp/x' }, 'linux', '/home/u')).toBe('/tmp/x');
    expect(stateDir({ NOTION_GATE_STATE_DIR: '/tmp/y' }, 'darwin', '/Users/u')).toBe('/tmp/y');
  });
  it('linux with XDG', () => {
    expect(configDir({ XDG_CONFIG_HOME: '/xdg/c' }, 'linux', '/home/u')).toBe('/xdg/c/notion-gate');
    expect(stateDir({ XDG_STATE_HOME: '/xdg/s' }, 'linux', '/home/u')).toBe('/xdg/s/notion-gate');
  });
  it('linux without XDG', () => {
    expect(configDir({}, 'linux', '/home/u')).toBe('/home/u/.config/notion-gate');
    expect(stateDir({}, 'linux', '/home/u')).toBe('/home/u/.local/state/notion-gate');
  });
  it('relative XDG is ignored (spec requires absolute)', () => {
    expect(configDir({ XDG_CONFIG_HOME: 'rel' }, 'linux', '/home/u')).toBe('/home/u/.config/notion-gate');
  });
  it('mac uses ~/.config', () => {
    expect(configDir({}, 'darwin', '/Users/u')).toBe('/Users/u/.config/notion-gate');
  });
  it('windows with APPDATA/LOCALAPPDATA', () => {
    const env = { APPDATA: 'C:\\Users\\U\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\U\\AppData\\Local' };
    expect(configDir(env, 'win32', 'C:\\Users\\U')).toBe('C:\\Users\\U\\AppData\\Roaming\\notion-gate');
    expect(stateDir(env, 'win32', 'C:\\Users\\U')).toBe('C:\\Users\\U\\AppData\\Local\\notion-gate');
  });
  it('windows without APPDATA falls back to home', () => {
    expect(configDir({}, 'win32', 'C:\\Users\\U')).toBe('C:\\Users\\U\\AppData\\Roaming\\notion-gate');
    expect(stateDir({}, 'win32', 'C:\\Users\\U')).toBe('C:\\Users\\U\\AppData\\Local\\notion-gate');
  });
  it('paths with spaces', () => {
    expect(configDir({}, 'win32', 'C:\\Users\\My Name')).toBe('C:\\Users\\My Name\\AppData\\Roaming\\notion-gate');
    expect(configDir({}, 'linux', '/home/my name')).toBe('/home/my name/.config/notion-gate');
  });
});

describe('normalizeKey', () => {
  it('windows: case-insensitive, separators, trailing slash', () => {
    expect(normalizeKey('C:/Work/Proj/', 'win32')).toBe('c:\\work\\proj');
    expect(normalizeKey('c:\\work\\PROJ', 'win32')).toBe('c:\\work\\proj');
  });
  it('windows: drive root keeps its separator', () => {
    expect(normalizeKey('C:\\', 'win32')).toBe('c:\\');
  });
  it('windows: UNC', () => {
    expect(normalizeKey('\\\\Server\\Share\\Dir\\', 'win32')).toBe('\\\\server\\share\\dir');
    expect(normalizeKey('\\\\Server\\Share\\', 'win32')).toBe('\\\\server\\share\\');
  });
  it('posix: case-sensitive, trailing slash, dot segments', () => {
    expect(normalizeKey('/Work/a/../Proj/', 'linux')).toBe('/Work/Proj');
    expect(normalizeKey('/', 'linux')).toBe('/');
  });
  it('spaces preserved', () => {
    expect(normalizeKey('/a b/c d/', 'darwin')).toBe('/a b/c d');
  });
});

describe('fileUriToPath', () => {
  it('posix', () => expect(fileUriToPath('file:///home/u/my%20proj', 'linux')).toBe('/home/u/my proj'));
  it('windows drive', () => expect(fileUriToPath('file:///C:/Users/U/proj', 'win32')).toBe('C:\\Users\\U\\proj'));
  it('windows UNC', () => expect(fileUriToPath('file://server/share/proj', 'win32')).toBe('\\\\server\\share\\proj'));
  it('non-file uri', () => expect(fileUriToPath('https://example.com/x', 'linux')).toBeUndefined());
  it('garbage', () => expect(fileUriToPath('not a uri', 'linux')).toBeUndefined());
});
