export class HostBackoff {
  private readonly hosts = new Map<string, { failures: number; until: number }>();

  constructor(
    private readonly initialDelay: number,
    private readonly maxAttempts: number,
    private readonly now = () => performance.now(),
  ) {}

  fail(host: string): void {
    const failures = Math.min((this.hosts.get(host)?.failures ?? 0) + 1, this.maxAttempts);
    const delay = Math.min(this.initialDelay * 2 ** (failures - 1), Number.MAX_SAFE_INTEGER);
    this.hosts.set(host, { failures, until: this.now() + delay });
  }

  succeed(host: string): void {
    this.hosts.delete(host);
  }

  isBackingOff(host: string): boolean {
    const state = this.hosts.get(host);
    return state !== undefined && state.until > this.now();
  }
}
