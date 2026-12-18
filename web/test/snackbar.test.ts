import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import Snackbar from '../src/ui/Snackbar.svelte';
import { SNACK_MS, SnackbarStore } from '../src/ui/snackbar.svelte.ts';

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('the snackbar', () => {
  it('shows a message with Dismiss, as a polite status', async () => {
    const store = new SnackbarStore();
    render(Snackbar, { props: { store } });
    store.show({ text: 'Restored from the backup' });
    await tick();
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Restored from the backup');
    expect(status.getAttribute('aria-live')).toBe('polite');
    await fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(store.current).toBeNull();
  });

  it('puts the page’s title in bold, without quotes', async () => {
    const store = new SnackbarStore();
    store.show({ text: [{ strong: 'Welcome to Daedalus' }, ' moved to Trash'], action: { label: 'Undo', run: vi.fn() } });
    render(Snackbar, { props: { store } });
    const status = screen.getByRole('status');
    expect(status.querySelector('b')?.textContent).toBe('Welcome to Daedalus');
    expect(status.querySelector('.snackbar-text')?.textContent).toBe('Welcome to Daedalus moved to Trash');
    expect(store.message).toBe('Welcome to Daedalus moved to Trash');
  });

  it('runs its Undo once and goes away', async () => {
    const run = vi.fn();
    const store = new SnackbarStore();
    store.show({ text: 'Moved to Trash', action: { label: 'Undo', run } });
    render(Snackbar, { props: { store } });
    await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(store.current).toBeNull();
  });

  it('keeps the live region in place while empty', () => {
    render(Snackbar, { props: { store: new SnackbarStore() } });
    expect(screen.getByRole('status').textContent?.trim()).toBe('');
  });
});

describe('the snackbar’s time', () => {
  it('goes after its time, or stays up with a timeout of 0', () => {
    vi.useFakeTimers();
    const store = new SnackbarStore();
    store.show({ text: 'Saved' });
    vi.advanceTimersByTime(SNACK_MS - 10);
    expect(store.current).not.toBeNull();
    vi.advanceTimersByTime(20);
    expect(store.current).toBeNull();

    store.show({ text: 'Looks like Shell. Make it a code block?', timeoutMs: 0 });
    vi.advanceTimersByTime(SNACK_MS * 10);
    expect(store.message).toBe('Looks like Shell. Make it a code block?');
    store.show({ text: 'Quick', timeoutMs: 500 });
    vi.advanceTimersByTime(510);
    expect(store.current).toBeNull();
  });

  it('isn’t dismissed while Undo has focus, and then runs out the time it had left', async () => {
    vi.useFakeTimers();
    const store = new SnackbarStore();
    store.show({ text: 'Moved to Trash', action: { label: 'Undo', run: vi.fn() } });
    render(Snackbar, { props: { store } });
    vi.advanceTimersByTime(1000);
    const undo = screen.getByRole('button', { name: 'Undo' });
    undo.focus();
    await tick();
    vi.advanceTimersByTime(SNACK_MS * 3);
    expect(store.current).not.toBeNull();

    undo.blur();
    await tick();
    vi.advanceTimersByTime(SNACK_MS - 1000 - 100);
    expect(store.current).not.toBeNull();
    vi.advanceTimersByTime(200);
    expect(store.current).toBeNull();
  });

  it('isn’t dismissed while the pointer is over it', async () => {
    vi.useFakeTimers();
    const store = new SnackbarStore();
    store.show({ text: 'Couldn’t save that change' });
    render(Snackbar, { props: { store } });
    const bar = screen.getByRole('status');
    await fireEvent.pointerEnter(bar);
    vi.advanceTimersByTime(SNACK_MS * 3);
    expect(store.current).not.toBeNull();
    await fireEvent.pointerLeave(bar);
    vi.advanceTimersByTime(SNACK_MS + 10);
    expect(store.current).toBeNull();
  });

  it('a held snackbar replaced by a newer one keeps the newer one up too, until let go', () => {
    vi.useFakeTimers();
    const store = new SnackbarStore();
    store.show({ text: 'First' });
    store.hold(true);
    store.show({ text: 'Second' });
    vi.advanceTimersByTime(SNACK_MS * 2);
    expect(store.message).toBe('Second');
    store.hold(false);
    vi.advanceTimersByTime(SNACK_MS + 10);
    expect(store.current).toBeNull();
  });

  it('a late timer leaves a newer message up', () => {
    vi.useFakeTimers();
    const store = new SnackbarStore();
    const first = store.show({ text: 'First' });
    store.show({ text: 'Second' });
    store.dismiss(first);
    expect(store.message).toBe('Second');
  });
});
