// 별칭(=연결)마다 하나씩 두는 직렬 큐. 요청 시작 간격을 intervalMs 이상으로 벌린다(기본 약 3 rps).
export const DEFAULT_INTERVAL_MS = 334;

export class RateQueue {
  private tail: Promise<unknown> = Promise.resolve();
  private lastStart = -Infinity;

  constructor(
    private readonly intervalMs = DEFAULT_INTERVAL_MS,
    private readonly now: () => number = () => Date.now(),
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(async () => {
      const wait = this.lastStart + this.intervalMs - this.now();
      if (wait > 0) await this.sleep(wait);
      this.lastStart = this.now();
    });
    // 앞선 작업 실패가 뒤 작업을 막지 않게 큐 꼬리는 항상 성공으로 둔다.
    this.tail = next.catch(() => undefined);
    return next.then(fn);
  }
}
