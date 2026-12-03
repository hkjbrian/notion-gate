// 감사 로그: JSONL + 해시 체인. 약속하는 것은 변조 "탐지"까지다(로그 파일을 쓸 수 있는 사람은 체인을 처음부터 다시 만들 수 있다).
// 여러 서버 프로세스가 동시에 쓰면 체인이 갈라질 수 있다 — verify가 그 지점을 보고한다.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { redactDeep } from '../util/redact.js';

export const AUDIT_FILE = 'audit.jsonl';
export const GENESIS = '0'.repeat(64);

export interface AuditInput {
  tool: string;
  alias?: string;
  workspace_id?: string;
  project?: string;
  target_id?: string;
  before?: { title?: string; properties?: unknown; parent?: unknown };
  outcome: 'ok' | 'denied' | 'error';
  error_code?: string;
  detail?: string;
}

export interface AuditRecord extends AuditInput {
  ts: string;
  seq: number;
  prev_hash: string;
  hash: string;
}

/** 키를 정렬한 결정적 JSON. 해시 입력으로 쓴다. */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
    .join(',')}}`;
}

export function hashRecord(r: Omit<AuditRecord, 'hash'>): string {
  return createHash('sha256').update(canonical(r)).digest('hex');
}

function lastLine(file: string): string | undefined {
  let fd: number;
  try {
    fd = fs.openSync(file, 'r');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
  try {
    const size = fs.fstatSync(fd).size;
    if (size === 0) return undefined;
    const len = Math.min(size, 256 * 1024);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split('\n').filter((l) => l.trim());
    return lines[lines.length - 1];
  } finally {
    fs.closeSync(fd);
  }
}

export class AuditLog {
  readonly file: string;
  constructor(
    dir: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.file = path.join(dir, AUDIT_FILE);
  }

  append(input: AuditInput): AuditRecord {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    // 매번 파일 끝을 다시 읽는다(다른 프로세스가 덧붙였을 수 있다).
    const last = lastLine(this.file);
    let prev_hash = GENESIS;
    let seq = 0;
    if (last) {
      try {
        const p = JSON.parse(last) as AuditRecord;
        prev_hash = p.hash;
        seq = p.seq + 1;
      } catch {
        prev_hash = createHash('sha256').update(last).digest('hex');
      }
    }
    const base = { ...redactDeep(input), ts: this.now().toISOString(), seq, prev_hash };
    const rec: AuditRecord = { ...base, hash: hashRecord(base) };
    fs.appendFileSync(this.file, `${JSON.stringify(rec)}\n`, { mode: 0o600 });
    return rec;
  }
}

export interface VerifyResult {
  ok: boolean;
  count: number;
  brokenAt?: number; // 1부터 센 줄 번호
  reason?: string;
}

export function verifyAudit(file: string): VerifyResult {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { ok: true, count: 0 };
    throw e;
  }
  const lines = raw.split('\n').filter((l) => l.trim());
  let prev = GENESIS;
  for (let i = 0; i < lines.length; i++) {
    let r: AuditRecord;
    try {
      r = JSON.parse(lines[i]!) as AuditRecord;
    } catch {
      return { ok: false, count: i, brokenAt: i + 1, reason: 'JSON 파싱 실패' };
    }
    const { hash, ...rest } = r;
    if (r.prev_hash !== prev) return { ok: false, count: i, brokenAt: i + 1, reason: 'prev_hash 불일치(삭제·삽입·순서 변경 또는 동시 기록)' };
    if (hashRecord(rest) !== hash) return { ok: false, count: i, brokenAt: i + 1, reason: 'hash 불일치(내용 변조)' };
    prev = hash;
  }
  return { ok: true, count: lines.length };
}
