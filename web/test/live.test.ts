import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { api } from '../src/lib/api.ts';
import { goLive } from '../src/lib/live.ts';
import { AppState } from '../src/lib/state.svelte.ts';
import SaveStatus from '../src/app/SaveStatus.svelte';
import { bootstrap, notebook } from './fixtures/tree.ts';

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
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('going live', () => {
  it('the first open boots: the stream is subscribed before the bootstrap is asked for, and every open after a drop boots again', async () => {
    const get = vi.spyOn(api, 'bootstrap').mockResolvedValue(bootstrap({ notebooks: [notebook('nb')] }));
    const onDrop = vi.fn();
    const app = new AppState();
    const stop = goLive(app, { onDrop });
    expect(FakeSource.all).toHaveLength(1);
    expect(get).not.toHaveBeenCalled();
    expect(app.online).toBe(false);

    latest().onopen!();
    await vi.advanceTimersByTimeAsync(0);
    expect(get).toHaveBeenCalledTimes(1);
    expect(app.booted).toBe(true);
    expect(app.online).toBe(true);

    // Events reach the tree
    latest().onmessage!({ data: JSON.stringify({ type: 'upsert', entity: 'notebook', data: notebook('two', { position: 'a1' }) }) });
    expect([...app.notebooks.keys()]).toEqual(['nb', 'two']);

    // A drop: Offline, and the app asks whether it is still signed in; the next open boots again
    latest().onerror!();
    expect(app.online).toBe(false);
    expect(onDrop).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    latest().onopen!();
    await vi.advanceTimersByTimeAsync(0);
    expect(get).toHaveBeenCalledTimes(2);
    expect(app.online).toBe(true);

    stop();
    expect(latest().closed).toBe(true);
    expect(app.online).toBe(false);
  });
});

describe('waking', () => {
  it('the network back or the tab shown again: the stream, the tree and onWake are tried at once; stopped, nothing is', async () => {
    const get = vi.spyOn(api, 'bootstrap').mockRejectedValue(new TypeError('Failed to fetch'));
    const onWake = vi.fn();
    const app = new AppState();
    const wake = vi.spyOn(app, 'wake');
    const stop = goLive(app, { onWake });
    latest().onopen!();
    await vi.advanceTimersByTimeAsync(0);
    expect(get).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event('online'));
    expect(wake).toHaveBeenCalledTimes(1);
    expect(onWake).toHaveBeenCalledTimes(1);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(wake).toHaveBeenCalledTimes(2);
    expect(onWake).toHaveBeenCalledTimes(2);

    stop();
    window.dispatchEvent(new Event('online'));
    expect(wake).toHaveBeenCalledTimes(2);
    expect(onWake).toHaveBeenCalledTimes(2);
  });
});

describe('the save status', () => {
  it('says Saved, Saving…, Offline or Not saved, and promises a closed tab nothing it can’t keep', async () => {
    const { rerender } = render(SaveStatus, { props: { status: 'saved', persistent: true } });
    const status = () => screen.getByRole('status');
    expect(status().textContent?.trim()).toBe('Saved');
    await rerender({ status: 'saving', persistent: true });
    expect(status().textContent?.trim()).toBe('Saving…');
    await rerender({ status: 'offline', persistent: true });
    expect(status().textContent?.trim()).toBe('Offline');
    expect(status().dataset.tip).toBe('Can’t reach the server: changes are kept in this browser and sent when it’s back');
    await rerender({ status: 'offline', persistent: false });
    expect(status().dataset.tip).toBe('Can’t reach the server: changes are sent when it’s back, as long as this tab stays open');
    // A box the server refused: not saved, and where to look
    await rerender({ status: 'unsaved', persistent: true });
    expect(status().textContent?.trim()).toBe('Not saved');
    expect(status().dataset.tip).toBe('A box couldn’t be saved. Open it to see why.');
    expect(status().dataset.state).toBe('unsaved');
  });
});
