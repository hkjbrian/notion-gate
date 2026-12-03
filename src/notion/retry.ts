// 재시도 정책. GET만 재시도한다. 쓰기(POST·PATCH)는 결과를 알 수 없을 때 중복 실행 위험이 있어 자동 재시도하지 않는다.
export interface RetryPolicy {
  maxRetries: number;
  baseMs: number;
  maxBackoffMs: number;
  /** Retry-After가 이보다 길면 기다리지 않고 RATE_LIMITED로 끝낸다. */
  maxWaitMs: number;
}

export const DEFAULT_RETRY: RetryPolicy = { maxRetries: 3, baseMs: 500, maxBackoffMs: 8000, maxWaitMs: 60_000 };

export const isWrite = (method: string): boolean => method.toUpperCase() !== 'GET';

export function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 529 || status === 500 || status === 502 || status === 503 || status === 504;
}

/** Retry-After는 정수 초(문서 확인). HTTP-date 형식이 오면 해석해 본다. */
export function parseRetryAfter(header: string | null | undefined, nowMs: number): number | undefined {
  if (!header) return undefined;
  const n = Number(header.trim());
  if (Number.isFinite(n) && n >= 0) return Math.round(n * 1000);
  const t = Date.parse(header);
  if (Number.isFinite(t)) return Math.max(0, t - nowMs);
  return undefined;
}

/** 지수 백오프 + full jitter. attempt는 0부터. */
export function backoffMs(attempt: number, p: RetryPolicy, random: () => number): number {
  const cap = Math.min(p.maxBackoffMs, p.baseMs * 2 ** attempt);
  return Math.floor(cap / 2 + random() * (cap / 2));
}
