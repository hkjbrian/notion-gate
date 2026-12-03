// 토큰처럼 보이는 문자열을 가린다. 로그·오류 메시지·감사 로그에 쓰기 전에 항상 거친다.
const PATTERNS: RegExp[] = [
  /\bntn_[A-Za-z0-9_-]+/g,
  /\bsecret_[A-Za-z0-9_-]+/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
];

export function redact(input: string): string {
  let out = input;
  for (const re of PATTERNS) {
    out = out.replace(re, (m) => {
      if (/^bearer/i.test(m)) return 'Bearer [REDACTED]';
      const prefix = m.startsWith('ntn_') ? 'ntn_' : 'secret_';
      return `${prefix}[REDACTED]`;
    });
  }
  return out;
}

export function redactDeep<T>(value: T): T {
  if (typeof value === 'string') return redact(value) as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = /^authorization$/i.test(k) ? '[REDACTED]' : redactDeep(v);
    }
    return out as T;
  }
  return value;
}
