import type { RequestGate } from "./anilist/request-queue";

type Fetcher = typeof fetch;

/** One identifying User-Agent for every provider adapter; unversioned so it cannot go stale. */
export const PROVIDER_USER_AGENT = "AniStream (personal desktop app)";

export interface ProviderTransportOptions {
  gate: RequestGate;
  fetcher?: Fetcher;
  timeoutMs: number;
  /**
   * When set, `timeoutMs` covers only the request itself and this caps the wait for a gate slot,
   * so a busy queue (several lookups in a row) does not turn into false timeouts. When unset, one
   * deadline covers both, so a rate-limit pause surfaces as an error quickly.
   */
  queueTimeoutMs?: number;
  headers?: HeadersInit;
  redirect?: RequestRedirect;
}

/** How a caller's request waits: ahead of background ones, and until it is cancelled. */
export interface RequestWait {
  signal?: AbortSignal;
  /** Something the viewer is waiting for now. */
  priority?: boolean;
}

export interface ProviderRequestOptions extends RequestInit {
  dedupeKey?: string;
  /** Waits ahead of background requests in the gate (something the viewer is looking at). */
  gatePriority?: boolean;
  onResponse?: (response: Response, gate: RequestGate) => void | Promise<void>;
}

/**
 * Shared trusted-process request lifecycle. Provider adapters still own endpoint
 * semantics, status messages, response parsing, and normalized domain values.
 */
export class ProviderTransport {
  private readonly fetcher: Fetcher;

  public constructor(private readonly options: ProviderTransportOptions) {
    this.fetcher = options.fetcher ?? fetch;
  }

  public request(url: URL, request: ProviderRequestOptions = {}): Promise<Response> {
    const { dedupeKey = url.toString(), signal, gatePriority } = request;
    return this.runWithDeadline(
      dedupeKey,
      signal,
      (deadline) => this.dispatch(url, { ...request, signal: deadline }),
      gatePriority,
    );
  }

  public requestJson(url: URL, request: ProviderRequestOptions = {}): Promise<unknown> {
    return this.requestParsed(url, request, (response) => response.json() as Promise<unknown>);
  }

  public requestParsed<T>(
    url: URL,
    request: ProviderRequestOptions,
    parse: (response: Response) => Promise<T>,
  ): Promise<T> {
    const { dedupeKey = url.toString(), signal, gatePriority } = request;
    return this.runWithDeadline(
      dedupeKey,
      signal,
      async (deadline) => parse(await this.dispatch(url, { ...request, signal: deadline })),
      gatePriority,
    );
  }

  private runWithDeadline<T>(
    dedupeKey: string | undefined,
    callerSignal: AbortSignal | null | undefined,
    dispatch: (signal: AbortSignal) => Promise<T>,
    priority = false,
  ): Promise<T> {
    const timeout = new AbortController();
    const expire = () =>
      timeout.abort(new DOMException("Provider request timed out.", "TimeoutError"));
    const { timeoutMs, queueTimeoutMs } = this.options;
    let timeoutId = setTimeout(expire, queueTimeoutMs ?? timeoutMs);
    const combined = combineAbortSignals(callerSignal, timeout.signal);
    const request = this.options.gate.run(
      dedupeKey,
      () => {
        // Separate budgets: the request's own deadline starts once it leaves the queue.
        if (queueTimeoutMs !== undefined) {
          clearTimeout(timeoutId);
          timeoutId = setTimeout(expire, timeoutMs);
        }
        return dispatch(combined.signal);
      },
      combined.signal,
      { priority },
    );
    return request.finally(() => {
      clearTimeout(timeoutId);
      combined.dispose();
    });
  }

  private async dispatch(url: URL, request: ProviderRequestOptions): Promise<Response> {
    const {
      dedupeKey: _dedupeKey,
      gatePriority: _gatePriority,
      onResponse,
      signal,
      ...init
    } = request;
    const response = await this.fetcher(url, {
      ...init,
      headers: mergeHeaders(this.options.headers, init.headers),
      redirect: init.redirect ?? this.options.redirect,
      signal,
    });
    await onResponse?.(response, this.options.gate);
    return response;
  }
}

export async function mapSettledWithConcurrency<T, R>(
  values: readonly T[],
  concurrency: number,
  worker: (value: T, index: number) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results = new Array<PromiseSettledResult<R>>(values.length);
  let nextIndex = 0;
  const count = Math.max(1, Math.min(Math.floor(concurrency), values.length));
  await Promise.all(
    Array.from({ length: count }, async () => {
      for (;;) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= values.length) return;
        try {
          results[index] = { status: "fulfilled", value: await worker(values[index], index) };
        } catch (reason) {
          results[index] = { status: "rejected", reason };
        }
      }
    }),
  );
  return results;
}

function mergeHeaders(defaults?: HeadersInit, overrides?: HeadersInit): Record<string, string> {
  const headers = new Headers(defaults);
  new Headers(overrides).forEach((value, key) => headers.set(key, value));
  return Object.fromEntries(headers.entries());
}

function combineAbortSignals(
  caller: AbortSignal | null | undefined,
  timeout: AbortSignal,
): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController();
  const signals = caller ? [caller, timeout] : [timeout];
  const listeners: Array<{ signal: AbortSignal; abort: () => void }> = [];
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort(abortReason(signal));
      continue;
    }
    // Electron's hybrid EventTarget dispatch can clear event.currentTarget before a
    // listener runs. Capture the signal directly instead of trusting the Event object.
    const abort = (): void => controller.abort(abortReason(signal));
    listeners.push({ signal, abort });
    signal.addEventListener("abort", abort, { once: true });
  }
  return {
    signal: controller.signal,
    dispose: () =>
      listeners.forEach(({ signal, abort }) => signal.removeEventListener("abort", abort)),
  };
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException("The request was cancelled.", "AbortError");
}
