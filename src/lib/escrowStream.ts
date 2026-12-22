import { site } from './site';

export type EscrowStreamStatus = 'connecting' | 'live' | 'reconnecting' | 'fallback' | 'closed';

export interface EscrowStreamEventSource {
  readyState: number;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  close: () => void;
}

export type EventSourceConstructor = new (url: string) => EscrowStreamEventSource;

export interface EscrowStreamOptions {
  /** Called once per incoming SSE event (and on each fallback poll tick). */
  onEvent: () => void;
  /** Called whenever the stream connection status changes. */
  onStatusChange?: (status: EscrowStreamStatus) => void;
  /** Base reconnect delay in ms (default: 1000). */
  baseDelayMs?: number;
  /** Maximum reconnect delay in ms (default: 30000). */
  maxDelayMs?: number;
  /** Consecutive failed open / 503 attempts before falling back to polling (default: 3). */
  maxConsecutiveFailures?: number;
  /** Fallback polling interval in ms (default: 30000). */
  fallbackIntervalMs?: number;
  /** Custom EventSource constructor (defaults to globalThis.EventSource). */
  EventSourceImpl?: EventSourceConstructor;
  /** Random number generator in [0, 1) for jitter (defaults to Math.random). */
  random?: () => number;
}

export interface EscrowStreamHandle {
  close: () => void;
  getStatus: () => EscrowStreamStatus;
}

export const DEFAULT_BASE_DELAY_MS = 1_000;
export const DEFAULT_MAX_DELAY_MS = 30_000;
export const DEFAULT_MAX_CONSECUTIVE_FAILURES = 3;
export const DEFAULT_FALLBACK_INTERVAL_MS = 30_000;

/** Named SSE event types the backend may emit in addition to default `message` events. */
const NAMED_EVENTS = ['escrow.updated', 'contract.updated', 'deposit', 'release', 'dispute', 'update'] as const;

export function escrowStreamUrl(id: number | string): string {
  return `${site.apiUrl}/api/v1/contracts/${encodeURIComponent(String(id))}/stream`;
}

/**
 * Computes capped exponential backoff with jitter.
 * Returns a delay in `[capped / 2, capped]` so reconnects spread out without
 * collapsing to 0 ms.
 */
export function computeBackoffDelay(
  attempt: number,
  baseDelayMs = DEFAULT_BASE_DELAY_MS,
  maxDelayMs = DEFAULT_MAX_DELAY_MS,
  random: () => number = Math.random,
): number {
  const exponential = baseDelayMs * 2 ** Math.max(0, attempt);
  const capped = Math.min(maxDelayMs, exponential);
  const factor = 0.5 + Math.min(1, Math.max(0, random())) * 0.5;
  return Math.round(capped * factor);
}

function isServiceUnavailableError(event: Event): boolean {
  const maybe = event as Event & { status?: number; code?: string };
  if (maybe.status === 503) return true;
  if (maybe.code === 'sse_connection_limit' || maybe.code === 'draining') return true;
  return false;
}

/**
 * Opens a resilient SSE stream for a single escrow contract.
 *
 * - Reconnects on disconnect with capped exponential backoff and jitter.
 * - After repeated 503 / failed connection attempts, stops opening EventSource
 *   and falls back to invoking `onEvent` every 30 s so SWR revalidates.
 */
export function createEscrowStream(
  id: number | string,
  options: EscrowStreamOptions,
): EscrowStreamHandle {
  const {
    onEvent,
    onStatusChange,
    baseDelayMs = DEFAULT_BASE_DELAY_MS,
    maxDelayMs = DEFAULT_MAX_DELAY_MS,
    maxConsecutiveFailures = DEFAULT_MAX_CONSECUTIVE_FAILURES,
    fallbackIntervalMs = DEFAULT_FALLBACK_INTERVAL_MS,
    EventSourceImpl = typeof globalThis !== 'undefined'
      ? (globalThis.EventSource as unknown as EventSourceConstructor | undefined)
      : undefined,
    random = Math.random,
  } = options;

  let status: EscrowStreamStatus = 'connecting';
  let closed = false;
  let source: EscrowStreamEventSource | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let fallbackTimer: ReturnType<typeof setInterval> | null = null;
  let attempt = 0;
  let consecutiveFailures = 0;
  let openedSinceConnect = false;

  const setStatus = (next: EscrowStreamStatus) => {
    if (status === next) return;
    status = next;
    onStatusChange?.(next);
  };

  const clearTimers = () => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (fallbackTimer !== null) {
      clearInterval(fallbackTimer);
      fallbackTimer = null;
    }
  };

  const handleMessage = () => {
    if (closed) return;
    onEvent();
  };

  const teardownSource = () => {
    if (!source) return;
    const current = source;
    source = null;
    current.onopen = null;
    current.onmessage = null;
    current.onerror = null;
    for (const eventName of NAMED_EVENTS) {
      current.removeEventListener(eventName, handleMessage);
    }
    try {
      current.close();
    } catch {
      // Ignore close errors from already-closed or synthetic EventSource instances.
    }
  };

  const startFallback = () => {
    teardownSource();
    clearTimers();
    setStatus('fallback');
    fallbackTimer = setInterval(() => {
      if (!closed) {
        onEvent();
      }
    }, fallbackIntervalMs);
  };

  const scheduleReconnect = () => {
    if (closed) return;
    setStatus('reconnecting');
    const delay = computeBackoffDelay(attempt, baseDelayMs, maxDelayMs, random);
    attempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!closed) {
        connect();
      }
    }, delay);
  };

  const connect = () => {
    if (closed) return;
    if (!EventSourceImpl) {
      startFallback();
      return;
    }

    teardownSource();
    openedSinceConnect = false;

    const es = new EventSourceImpl(escrowStreamUrl(id));
    source = es;

    es.onopen = () => {
      if (closed || source !== es) return;
      openedSinceConnect = true;
      attempt = 0;
      consecutiveFailures = 0;
      setStatus('live');
    };

    es.onmessage = handleMessage;
    for (const eventName of NAMED_EVENTS) {
      es.addEventListener(eventName, handleMessage);
    }

    es.onerror = (event: Event) => {
      if (closed || source !== es) return;
      // Close immediately so the browser's built-in EventSource retry does not
      // race with our capped exponential backoff + jitter schedule.
      teardownSource();

      if (isServiceUnavailableError(event) || !openedSinceConnect) {
        consecutiveFailures += 1;
        if (consecutiveFailures >= maxConsecutiveFailures) {
          startFallback();
          return;
        }
      }

      scheduleReconnect();
    };
  };

  onStatusChange?.(status);
  connect();

  return {
    close() {
      if (closed) return;
      closed = true;
      clearTimers();
      teardownSource();
      setStatus('closed');
    },
    getStatus() {
      return status;
    },
  };
}
