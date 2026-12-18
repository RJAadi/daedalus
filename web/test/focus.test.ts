import { afterEach, describe, expect, it } from 'vitest';
import { trapTab } from '../src/ui/focus.ts';

afterEach(() => {
  document.body.innerHTML = '';
});

function box(html: string) {
  const el = document.body.appendChild(document.createElement('div'));
  el.tabIndex = -1;
  el.innerHTML = html;
  return el;
}

const press = (container: HTMLElement, shiftKey = false, key = 'Tab') => {
  const e = new KeyboardEvent('keydown', { key, shiftKey, cancelable: true });
  return { handled: trapTab(e, container, 'button:not([disabled]), input'), prevented: e.defaultPrevented };
};
const focused = () => (document.activeElement as HTMLElement).dataset.n ?? document.activeElement?.tagName;

describe('trapTab', () => {
  it('steps through the controls in order and wraps at both ends, skipping disabled ones', () => {
    const el = box('<button data-n="a"></button><button data-n="x" disabled></button><input data-n="b"><button data-n="c"></button>');
    el.querySelector<HTMLElement>('[data-n="a"]')!.focus();
    expect(press(el)).toEqual({ handled: true, prevented: true });
    expect(focused()).toBe('b');
    press(el);
    expect(focused()).toBe('c');
    press(el);
    expect(focused()).toBe('a');
    press(el, true);
    expect(focused()).toBe('c');
    press(el, true);
    expect(focused()).toBe('b');
  });

  it('from outside the list goes to the first (Tab) or the last (Shift+Tab)', () => {
    const el = box('<button data-n="a"></button><button data-n="b"></button>');
    el.focus();
    press(el);
    expect(focused()).toBe('a');
    el.focus();
    press(el, true);
    expect(focused()).toBe('b');
  });

  it('keeps only what `keep` lets through, and with nothing to step to focuses the container', () => {
    const el = box('<button data-n="a"></button><button data-n="b" class="off"></button>');
    el.querySelector<HTMLElement>('[data-n="a"]')!.focus();
    const e = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
    trapTab(e, el, 'button', (b) => !b.classList.contains('off'));
    expect(focused()).toBe('a');

    const empty = box('<span>Nothing to focus</span>');
    expect(press(empty)).toEqual({ handled: true, prevented: true });
    expect(document.activeElement).toBe(empty);
  });

  it('leaves every other key alone', () => {
    const el = box('<button data-n="a"></button>');
    el.querySelector<HTMLElement>('button')!.focus();
    expect(press(el, false, 'Enter')).toEqual({ handled: false, prevented: false });
    expect(focused()).toBe('a');
  });
});
