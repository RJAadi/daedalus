import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import Segmented from '../src/ui/Segmented.svelte';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const OPTIONS = [
  { value: 'plain', label: 'Plain' },
  { value: 'dots', label: 'Dots' },
  { value: 'ruled', label: 'Ruled lines' },
  { value: 'grid', label: 'Grid' },
];

function setup(options: { value: string; label: string; disabled?: boolean }[] = OPTIONS, value = 'plain') {
  const onchange = vi.fn();
  render(Segmented, { props: { label: 'Background', options, value, onchange } });
  const radios = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
  const checked = () => radios().find((r) => r.getAttribute('aria-checked') === 'true')?.textContent?.trim();
  return { onchange, radios, checked };
}

describe('Segmented', () => {
  it('arrow keys walk the choice on screen and hand on only where they stop', async () => {
    const { onchange, radios, checked } = setup();
    radios()[0].focus();
    for (let i = 0; i < 3; i++) {
      await fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(checked()).toBe('Grid');
    expect(document.activeElement?.textContent?.trim()).toBe('Grid');
    expect(onchange).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(400);
    expect(onchange).toHaveBeenCalledTimes(1);
    expect(onchange).toHaveBeenCalledWith('grid');
  });

  it('leaving the group hands the choice on at once', async () => {
    const { onchange, radios } = setup();
    const outside = document.body.appendChild(document.createElement('button'));
    radios()[0].focus();
    await fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    await fireEvent.focusOut(document.activeElement!, { relatedTarget: outside });
    expect(onchange).toHaveBeenCalledTimes(1);
    expect(onchange).toHaveBeenCalledWith('dots');
    await vi.advanceTimersByTimeAsync(1000);
    expect(onchange).toHaveBeenCalledTimes(1);
  });

  it('a click hands it on at once; the one already chosen sends nothing', async () => {
    const { onchange, radios } = setup();
    await fireEvent.click(radios()[0]);
    expect(onchange).not.toHaveBeenCalled();
    await fireEvent.click(radios()[2]);
    expect(onchange).toHaveBeenCalledWith('ruled');
  });

  it('a disabled option can’t be picked, and the arrows go past it', async () => {
    const { onchange, radios, checked } = setup([
      { value: 'daily', label: 'Daily' },
      { value: 'weekly', label: 'Weekly', disabled: true },
    ], 'daily');
    expect(radios()[1].disabled).toBe(true);
    await fireEvent.click(radios()[1]);
    radios()[0].focus();
    await fireEvent.keyDown(radios()[0], { key: 'ArrowRight' });
    await vi.advanceTimersByTimeAsync(500);
    await tick();
    expect(checked()).toBe('Daily');
    expect(onchange).not.toHaveBeenCalled();
  });
});
