import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectEvents } from '../src/lib/sse.ts';

/** A stand-in EventSource the test opens, fails and feeds by hand. */
class FakeSource {
  static all: FakeSource[] = [];
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onopen: (() => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeSource.all.push(this);
  }
  close() {
    this.closed = true;
  }
}
const latest = () => FakeSource.all[FakeSource.all.length - 1];

beforeEach(() => {
  vi.useFakeTimers();
  FakeSource.all = [];
  vi.stubGlobal('EventSource', FakeSource);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the event stream', () => {
  it('after a drop, re-bootstraps once the stream is open again, not on each try while the server is down', () => {
    const onReconnect = vi.fn();
    const onOpen = vi.fn();
    const stop = connectEvents({ onEvent: () => {}, onReconnect, onOpen });
    latest().onopen!();
    expect(onReconnect).not.toHaveBeenCalled();
    expect(onOpen).toHaveBeenCalledTimes(1);

    // The server goes away; the retries fail
    latest().onerror!();
    vi.advanceTimersByTime(1000);
    expect(FakeSource.all).toHaveLength(2);
    latest().onerror!();
    vi.advanceTimersByTime(1500);
    expect(FakeSource.all).toHaveLength(3);
    expect(onReconnect).not.toHaveBeenCalled();

    // Back: one re-bootstrap
    latest().onopen!();
    expect(onReconnect).toHaveBeenCalledTimes(1);
    latest().onmessage!({ data: JSON.stringify({ type: 'reset' }) });
    expect(onReconnect).toHaveBeenCalledTimes(1);
    stop();
    expect(latest().closed).toBe(true);
  });

  it('tells the app of every drop and refused try, so it can ask whether the session is over', () => {
    const onDrop = vi.fn();
    const stop = connectEvents({ onEvent: () => {}, onReconnect: () => {}, onDrop });
    latest().onopen!();
    expect(onDrop).not.toHaveBeenCalled();
    latest().onerror!();
    expect(onDrop).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    latest().onerror!();
    expect(onDrop).toHaveBeenCalledTimes(2);
    // Stopped (Login is up): no more tries
    stop();
    vi.advanceTimersByTime(60_000);
    expect(FakeSource.all).toHaveLength(2);
  });

  it('opens the events route, hands each event over, and skips what is not JSON', () => {
    const onEvent = vi.fn();
    const stop = connectEvents({ onEvent, onReconnect: () => {} });
    expect(latest().url).toBe('/api/events');
    latest().onmessage!({ data: 'not json' });
    latest().onmessage!({ data: '' });
    latest().onmessage!({ data: JSON.stringify({ type: 'delete', entity: 'box', id: 'b1' }) });
    expect(onEvent.mock.calls).toEqual([[{ type: 'delete', entity: 'box', id: 'b1' }]]);
    stop();
  });
});

