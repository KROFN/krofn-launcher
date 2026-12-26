// Shared HTTP retry/timeout helpers for small text fetches (catalog, manifest).

export const DEFAULT_HTTP_TIMEOUT_MS = 20_000;
export const DEFAULT_HTTP_ATTEMPTS = 3;

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Exponential backoff with a little jitter: base, 2*base, 4*base ... */
export function retryDelayMs(attempt: number, baseMs = 500): number {
  const exponential = baseMs * 2 ** Math.max(0, attempt - 1);
  return exponential + Math.floor(Math.random() * 100);
}

export function isTransientHttpStatus(status: number): boolean {
  return status >= 500 && status <= 599;
}

/** Combine the caller's cancellation signal with a per-attempt timeout. */
export function createAttemptSignal(external: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return external ? AbortSignal.any([external, timeout]) : timeout;
}

export function isExternalAbort(error: unknown, external: AbortSignal | undefined): boolean {
  if (external?.aborted) return true;
  const name = (error as { name?: string } | null)?.name;
  return name === "AbortError";
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
