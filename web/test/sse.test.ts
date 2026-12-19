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

  it('the browser back online, or the tab shown again, tries at once and starts the backoff again', () => {
    const onOpen = vi.fn();
    const stop = connectEvents({ onEvent: () => {}, onOpen });
    latest().onopen!();
    // Down for a while: the pauses have grown to 1.5 s, then 2.25 s
    latest().onerror!();
    vi.advanceTimersByTime(1000);
    latest().onerror!();
    vi.advanceTimersByTime(1500);
    latest().onerror!();
    expect(FakeSource.all).toHaveLength(3);

    // The network is back: a try now, not in 2.25 s
    window.dispatchEvent(new Event('online'));
    expect(FakeSource.all).toHaveLength(4);
    // That try fails: the next pause is 1 s again
    latest().onerror!();
    vi.advanceTimersByTime(999);
    expect(FakeSource.all).toHaveLength(4);
    vi.advanceTimersByTime(1);
    expect(FakeSource.all).toHaveLength(5);

    // Hidden then shown while a pause runs: a try at once; shown while a try is out or open, nothing more
    latest().onerror!();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(FakeSource.all).toHaveLength(5);
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(FakeSource.all).toHaveLength(6);
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('online'));
    expect(FakeSource.all).toHaveLength(6);
    latest().onopen!();
    window.dispatchEvent(new Event('online'));
    expect(FakeSource.all).toHaveLength(6);
    expect(onOpen).toHaveBeenCalledTimes(2);

    // Stopped: the events no longer open anything
    latest().onerror!();
    stop();
    window.dispatchEvent(new Event('online'));
    vi.advanceTimersByTime(60_000);
    expect(FakeSource.all).toHaveLength(6);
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

