import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import DialogHarness from './fixtures/DialogHarness.svelte';
import ConfirmHost from '../src/ui/ConfirmHost.svelte';
import { confirm, confirms } from '../src/ui/confirm.svelte.ts';

beforeAll(() => {
  Element.prototype.animate = vi.fn(() => ({ finished: Promise.resolve(), cancel() {} }) as unknown as Animation);
});

afterEach(() => {
  confirms.current?.answer(false);
  document.body.innerHTML = '';
});

const text = () => (document.activeElement as HTMLElement | null)?.textContent?.trim();

describe('the dialog', () => {
  it('is modal, starts on its autofocus control, keeps Tab inside, and gives focus back to its invoker', async () => {
    const invoker = document.body.appendChild(document.createElement('button'));
    invoker.focus();
    const onclose = vi.fn();
    const { rerender } = render(DialogHarness, { props: { onclose } });
    await tick();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('harness-title');
    expect(text()).toBe('Second');

    await fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(text()).toBe('Third');
    await fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(text()).toBe('First');
    await fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    expect(text()).toBe('Third');

    await rerender({ open: false });
    await tick();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(invoker);
  });

  it('closes on Escape, without the key reaching the page, and on a press on the scrim', async () => {
    const onclose = vi.fn();
    const pageKeys = vi.fn();
    document.addEventListener('keydown', pageKeys);
    render(DialogHarness, { props: { onclose } });
    await tick();
    await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(onclose).toHaveBeenCalledTimes(1);
    expect(pageKeys).not.toHaveBeenCalled();
    await fireEvent.click(document.querySelector('.dialog-scrim')!);
    expect(onclose).toHaveBeenCalledTimes(2);
    document.removeEventListener('keydown', pageKeys);
  });
});

describe('the confirm dialog', () => {
  it('asks with Cancel focused, so a stray Enter or Delete can’t confirm; Escape counts as Cancel', async () => {
    render(ConfirmHost, { props: { reduced: true } });
    const asked = confirm({ title: 'Empty the Trash?', message: [{ strong: '4 items' }, ' are deleted for good.'], confirmLabel: 'Empty Trash', danger: true });
    await tick();
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')!;
    expect(dialog.querySelector('h2')?.textContent).toBe('Empty the Trash?');
    expect(dialog.querySelector('b')?.textContent).toBe('4 items');
    expect(dialog.getAttribute('aria-describedby')).toBe(dialog.querySelector('p')?.id);
    expect(text()).toBe('Cancel');
    const danger = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Empty Trash')!;
    expect(danger.classList.contains('btn-danger')).toBe(true);
    await fireEvent.keyDown(document.activeElement!, { key: 'Delete' });
    expect(confirms.current).not.toBeNull();
    await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await expect(asked).resolves.toBe(false);
    await tick();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('answers yes from its confirm button', async () => {
    render(ConfirmHost, { props: { reduced: true } });
    const asked = confirm({ title: 'Empty the Trash?', confirmLabel: 'Empty Trash', danger: true });
    await tick();
    const yes = Array.from(document.querySelectorAll('[role="alertdialog"] button')).find((b) => b.textContent?.trim() === 'Empty Trash')!;
    await fireEvent.click(yes);
    await expect(asked).resolves.toBe(true);
  });
});
