import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { SWRConfig } from 'swr';
import {
  computeBackoffDelay,
  createEscrowStream,
  DEFAULT_FALLBACK_INTERVAL_MS,
  escrowStreamUrl,
  type EscrowStreamEventSource,
  type EscrowStreamStatus,
} from '@/lib/escrowStream';
import { useEscrowStream } from '@/hooks/useEscrowStream';
import { contractKey } from '@/lib/swr';

class FakeEventSource implements EscrowStreamEventSource {
  static instances: FakeEventSource[] = [];

  readonly url: string;
  readyState = 0;
  closed = false;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  private listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    this.listeners.get(type)?.delete(listener);
  }

  close(): void {
    this.closed = true;
    this.readyState = 2;
  }

  emitOpen(): void {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }

  emitMessage(data = '{}'): void {
    this.onmessage?.(new MessageEvent('message', { data }));
  }

  emitNamedEvent(type: string, data = '{}'): void {
    const event = new MessageEvent(type, { data });
    for (const listener of this.listeners.get(type) ?? []) {
      if (typeof listener === 'function') {
        listener(event);
      } else {
        listener.handleEvent(event);
      }
    }
  }

  emitError(extra?: { status?: number; code?: string }): void {
    const event = Object.assign(new Event('error'), extra);
    this.onerror?.(event);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeEventSource.instances = [];
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('computeBackoffDelay', () => {
  it('applies capped exponential backoff with jitter', () => {
    expect(computeBackoffDelay(0, 1000, 30_000, () => 0)).toBe(500);
    expect(computeBackoffDelay(0, 1000, 30_000, () => 1)).toBe(1000);
    expect(computeBackoffDelay(1, 1000, 30_000, () => 1)).toBe(2000);
    expect(computeBackoffDelay(3, 1000, 30_000, () => 1)).toBe(8000);
    // Capped at maxDelayMs
    expect(computeBackoffDelay(10, 1000, 30_000, () => 1)).toBe(30_000);
    expect(computeBackoffDelay(10, 1000, 30_000, () => 0)).toBe(15_000);
  });
});

describe('createEscrowStream', () => {
  it('opens the contract SSE endpoint and triggers onEvent once per SSE event', () => {
    const onEvent = vi.fn();
    const statuses: EscrowStreamStatus[] = [];

    const stream = createEscrowStream(42, {
      onEvent,
      onStatusChange: (s) => statuses.push(s),
      EventSourceImpl: FakeEventSource,
    });

    expect(FakeEventSource.instances).toHaveLength(1);
    const es = FakeEventSource.instances[0];
    expect(es.url).toBe(escrowStreamUrl(42));
    expect(es.url).toMatch(/\/api\/v1\/contracts\/42\/stream$/);

    es.emitOpen();
    expect(stream.getStatus()).toBe('live');

    es.emitMessage('{"type":"deposit"}');
    expect(onEvent).toHaveBeenCalledTimes(1);

    es.emitNamedEvent('escrow.updated', '{"status":"Funded"}');
    expect(onEvent).toHaveBeenCalledTimes(2);

    stream.close();
    expect(es.closed).toBe(true);
    expect(stream.getStatus()).toBe('closed');
    expect(statuses).toEqual(['connecting', 'live', 'closed']);
  });

  it('reconnects on disconnect with capped exponential backoff and jitter', () => {
    const onEvent = vi.fn();
    const statuses: EscrowStreamStatus[] = [];

    const stream = createEscrowStream(7, {
      onEvent,
      onStatusChange: (s) => statuses.push(s),
      EventSourceImpl: FakeEventSource,
      baseDelayMs: 1000,
      maxDelayMs: 4000,
      maxConsecutiveFailures: 5,
      random: () => 1, // deterministic upper bound: 1000, 2000, 4000, 4000
    });

    const first = FakeEventSource.instances[0];
    first.emitOpen();
    expect(stream.getStatus()).toBe('live');

    // Disconnect after open -> attempt 0 -> 1000ms
    first.emitError();
    expect(first.closed).toBe(true);
    expect(stream.getStatus()).toBe('reconnecting');
    expect(FakeEventSource.instances).toHaveLength(1);

    vi.advanceTimersByTime(999);
    expect(FakeEventSource.instances).toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(FakeEventSource.instances).toHaveLength(2);

    // Second disconnect before open -> attempt 1 -> 2000ms
    FakeEventSource.instances[1].emitError();
    vi.advanceTimersByTime(1999);
    expect(FakeEventSource.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeEventSource.instances).toHaveLength(3);

    // Third disconnect -> attempt 2 -> 4000ms (capped)
    FakeEventSource.instances[2].emitError();
    vi.advanceTimersByTime(3999);
    expect(FakeEventSource.instances).toHaveLength(3);
    vi.advanceTimersByTime(1);
    expect(FakeEventSource.instances).toHaveLength(4);

    // Reconnect succeeds -> backoff resets
    FakeEventSource.instances[3].emitOpen();
    expect(stream.getStatus()).toBe('live');

    stream.close();
  });

  it('stops after repeated 503s and falls back to 30s interval revalidation', () => {
    const onEvent = vi.fn();
    const statuses: EscrowStreamStatus[] = [];

    const stream = createEscrowStream(99, {
      onEvent,
      onStatusChange: (s) => statuses.push(s),
      EventSourceImpl: FakeEventSource,
      baseDelayMs: 500,
      maxConsecutiveFailures: 3,
      random: () => 1,
    });

    // 1st 503
    FakeEventSource.instances[0].emitError({ status: 503, code: 'sse_connection_limit' });
    vi.advanceTimersByTime(500);
    expect(FakeEventSource.instances).toHaveLength(2);

    // 2nd 503
    FakeEventSource.instances[1].emitError({ status: 503, code: 'draining' });
    vi.advanceTimersByTime(1000);
    expect(FakeEventSource.instances).toHaveLength(3);

    // 3rd 503 -> enters fallback mode, no more EventSource instances created
    FakeEventSource.instances[2].emitError({ status: 503, code: 'sse_connection_limit' });
    expect(stream.getStatus()).toBe('fallback');
    expect(onEvent).not.toHaveBeenCalled();

    vi.advanceTimersByTime(DEFAULT_FALLBACK_INTERVAL_MS);
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(FakeEventSource.instances).toHaveLength(3);

    vi.advanceTimersByTime(DEFAULT_FALLBACK_INTERVAL_MS);
    expect(onEvent).toHaveBeenCalledTimes(2);

    // Cleanup stops the fallback interval
    stream.close();
    vi.advanceTimersByTime(DEFAULT_FALLBACK_INTERVAL_MS * 3);
    expect(onEvent).toHaveBeenCalledTimes(2);
    expect(statuses).toContain('fallback');
    expect(statuses[statuses.length - 1]).toBe('closed');
  });
});

describe('useEscrowStream', () => {
  const originalEventSource = globalThis.EventSource;
  const originalOnLine = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');
  const originalVisibility = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');

  beforeEach(() => {
    globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  });

  afterEach(() => {
    globalThis.EventSource = originalEventSource;
    if (originalOnLine) Object.defineProperty(Navigator.prototype, 'onLine', originalOnLine);
    if (originalVisibility) Object.defineProperty(Document.prototype, 'visibilityState', originalVisibility);
  });

  it('revalidates contractKey(id) once per event and closes on hidden, offline, and unmount', () => {
    const fetcher = vi.fn().mockResolvedValue({ id: 42 });
    const statuses: EscrowStreamStatus[] = [];

    function Harness({ id }: { id: number }) {
      const status = useEscrowStream(id);
      statuses.push(status);
      return <div data-testid="status">{status}</div>;
    }

    const { unmount } = render(
      <SWRConfig value={{ provider: () => new Map(), fetcher }}>
        <Harness id={42} />
      </SWRConfig>,
    );

    expect(FakeEventSource.instances).toHaveLength(1);
    const first = FakeEventSource.instances[0];
    expect(first.url).toBe(escrowStreamUrl(42));
    expect(contractKey(42)).toBe('/api/v1/contracts/42');

    act(() => {
      first.emitOpen();
      first.emitMessage('{"event":"deposit"}');
    });

    // Tab hidden -> closes stream
    act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(first.closed).toBe(true);

    // Tab visible again -> reopens stream
    act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(FakeEventSource.instances).toHaveLength(2);
    const second = FakeEventSource.instances[1];
    expect(second.closed).toBe(false);

    // Browser goes offline -> closes stream
    act(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
      window.dispatchEvent(new Event('offline'));
    });
    expect(second.closed).toBe(true);

    // Browser back online -> reopens stream
    act(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
      window.dispatchEvent(new Event('online'));
    });
    expect(FakeEventSource.instances).toHaveLength(3);
    const third = FakeEventSource.instances[2];
    expect(third.closed).toBe(false);

    // Unmount -> closes stream
    unmount();
    expect(third.closed).toBe(true);
  });
});
