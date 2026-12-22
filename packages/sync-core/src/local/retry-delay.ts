function assertCount(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative safe integer`);
  }
}

function backoffDelay(failures: number, baseMs: number, capMs: number): number {
  if (failures === 0 || baseMs === 0) return 0;
  let delay = Math.min(baseMs, capMs);
  // Stops at the cap, so a huge failure count neither overflows nor spins.
  for (let n = 1; n < failures && delay < capMs; n += 1) delay = Math.min(delay * 2, capMs);
  return delay;
}

export function nextRetryAt(
  nowMs: number,
  failures: number,
  baseMs: number,
  capMs: number,
  retryAfterMs = 0,
): number {
  assertCount(nowMs, 'nowMs');
  assertCount(failures, 'failures');
  assertCount(baseMs, 'baseMs');
  assertCount(capMs, 'capMs');
  assertCount(retryAfterMs, 'retryAfterMs');
  // The server's Retry-After is a minimum, so the cap does not bound it.
  const at = nowMs + Math.max(backoffDelay(failures, baseMs, capMs), retryAfterMs);
  assertCount(at, 'retry time');
  return at;
}
