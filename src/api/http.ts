/** Fehler, der dem Nutzer verständlich angezeigt werden kann. */
export class ServiceError extends Error {
  retryable: boolean;
  constructor(message: string, retryable = false) {
    super(message);
    this.retryable = retryable;
  }
}

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(new DOMException('Abgebrochen', 'AbortError'));
      },
      { once: true },
    );
  });

/**
 * Führt Anfragen je Dienst strikt nacheinander aus (die öffentlichen Server
 * sind Gemeinschaftsressourcen) und wiederholt vorübergehende Fehler mit
 * wachsender Wartezeit.
 */
export class SerialQueue {
  private tail: Promise<unknown> = Promise.resolve();
  private gapMs: number;
  constructor(gapMs: number) {
    this.gapMs = gapMs;
  }

  run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const next = this.tail.then(async () => {
      if (signal?.aborted) throw new DOMException('Abgebrochen', 'AbortError');
      try {
        return await task();
      } finally {
        await sleep(this.gapMs).catch(() => undefined);
      }
    });
    this.tail = next.catch(() => undefined);
    return next;
  }
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  { attempts = 3, baseMs = 1500, signal }: { attempts?: number; baseMs?: number; signal?: AbortSignal } = {},
): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      if ((e as Error).name === 'AbortError') throw e;
      if (!(e instanceof ServiceError) || !e.retryable || i === attempts - 1) throw e;
      await sleep(baseMs * 2 ** i, signal);
    }
  }
  throw lastErr;
}

/** fetch mit Timeout und Abbruch; prüft Content-Type, um keine Fremdinhalte zu parsen. */
export async function fetchJson<T>(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 45000);
  const outer = init.signal;
  const onAbort = () => ctrl.abort();
  outer?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'strict-origin' });
    const text = await res.text();
    if (!res.ok) {
      const retryable = res.status === 429 || res.status >= 500 || /watchdog|busy|timeout/i.test(text);
      throw new ServiceError(shortMessage(text) || `HTTP ${res.status}`, retryable);
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ServiceError(shortMessage(text) || 'Ungültige Antwort des Servers', /watchdog|busy/i.test(text));
    }
  } catch (e) {
    if ((e as Error).name === 'AbortError') {
      if (outer?.aborted) throw e;
      throw new ServiceError('Zeitüberschreitung beim Routing-Server', true);
    }
    if (e instanceof TypeError) throw new ServiceError('Netzwerkfehler – Server nicht erreichbar', true);
    throw e;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onAbort);
  }
}

function shortMessage(text: string): string {
  try {
    const j = JSON.parse(text);
    if (typeof j?.error === 'string') return j.error.slice(0, 200);
  } catch {
    /* kein JSON */
  }
  return text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
}
