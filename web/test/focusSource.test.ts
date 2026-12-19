import { afterEach, describe, expect, it } from 'vitest';
import { installFocusSource } from '../src/lib/focusSource.ts';

let stop: (() => void) | null = null;
afterEach(() => {
  stop?.();
  stop = null;
  delete document.documentElement.dataset.focusBy;
  document.body.innerHTML = '';
});

const by = () => document.documentElement.dataset.focusBy;

describe('how focus came', () => {
  it('a key before focus moves: by key; a press: by pointer; typing where focus already is changes nothing', () => {
    stop = installFocusSource();
    const [a, b] = ['a', 'b'].map((id) => {
      const el = document.createElement('button');
      el.id = id;
      document.body.append(el);
      return el;
    });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    a.focus();
    expect(by()).toBe('key');

    b.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    b.focus();
    expect(by()).toBe('pointer');
    // Typing in what the pointer focused: still the pointer's
    b.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));
    expect(by()).toBe('pointer');
    // Escape or Tab then moves it: by key
    a.focus();
    expect(by()).toBe('key');
  });

  it('stopped, it says nothing more', () => {
    stop = installFocusSource();
    stop();
    stop = null;
    const a = document.createElement('button');
    document.body.append(a);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    a.focus();
    expect(by()).toBeUndefined();
  });
});
