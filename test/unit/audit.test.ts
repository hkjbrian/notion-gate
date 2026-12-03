import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AuditLog, GENESIS, verifyAudit } from '../../src/audit/log.js';
import { FAKE_TOKEN } from '../fixtures/fake.js';
import { tmpDir } from '../fixtures/tmp.js';

describe('audit hash chain', () => {
  const mk = () => new AuditLog(tmpDir(), () => new Date('2026-01-01T00:00:00Z'));

  it('chains records and verifies', () => {
    const a = mk();
    const r1 = a.append({ tool: 'create_page', alias: 'a', outcome: 'ok' });
    const r2 = a.append({ tool: 'trash_page', alias: 'a', outcome: 'denied', error_code: 'PERMISSION_DENIED' });
    expect(r1.prev_hash).toBe(GENESIS);
    expect(r2.prev_hash).toBe(r1.hash);
    expect(r2.seq).toBe(1);
    expect(verifyAudit(a.file)).toEqual({ ok: true, count: 2 });
  });

  it('detects content tampering', () => {
    const a = mk();
    a.append({ tool: 'update_page', outcome: 'ok', before: { title: 'old' } });
    a.append({ tool: 'update_page', outcome: 'ok' });
    const lines = fs.readFileSync(a.file, 'utf8').split('\n');
    lines[0] = lines[0]!.replace('"old"', '"new"');
    fs.writeFileSync(a.file, lines.join('\n'));
    const v = verifyAudit(a.file);
    expect(v.ok).toBe(false);
    expect(v.brokenAt).toBe(1);
  });

  it('detects deleted line', () => {
    const a = mk();
    for (let i = 0; i < 3; i++) a.append({ tool: 'append', outcome: 'ok' });
    const lines = fs.readFileSync(a.file, 'utf8').split('\n').filter(Boolean);
    fs.writeFileSync(a.file, `${[lines[0], lines[2]].join('\n')}\n`);
    expect(verifyAudit(a.file)).toMatchObject({ ok: false, brokenAt: 2 });
  });

  it('redacts token-like strings', () => {
    const a = mk();
    a.append({ tool: 'x', outcome: 'error', detail: `oops ${FAKE_TOKEN}` });
    expect(fs.readFileSync(a.file, 'utf8')).not.toContain(FAKE_TOKEN);
  });

  it('continues an existing chain across instances', () => {
    const dir = tmpDir();
    new AuditLog(dir).append({ tool: 'a', outcome: 'ok' });
    new AuditLog(dir).append({ tool: 'b', outcome: 'ok' });
    expect(verifyAudit(new AuditLog(dir).file)).toEqual({ ok: true, count: 2 });
  });

  it('missing file verifies as empty', () => {
    expect(verifyAudit(`${tmpDir()}/nope.jsonl`)).toEqual({ ok: true, count: 0 });
  });
});
