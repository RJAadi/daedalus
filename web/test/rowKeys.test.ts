import { describe, expect, it, vi } from 'vitest';
import { rowKeys, tabStop } from '../src/nav/rowKeys.ts';

function list() {
  const ul = document.createElement('ul');
  ul.innerHTML = ['a', 'b', 'c'].map((id) => `<li><button class="it" data-id="${id}">${id}</button><button class="more">…</button></li>`).join('');
  document.body.replaceChildren(ul);
  const on = { step: vi.fn(), menu: vi.fn(), rename: vi.fn() };
  const row = (id: string) => ul.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  for (const id of ['a', 'b', 'c']) row(id).addEventListener('keydown', (e) => rowKeys(e, ul, '.it[data-id]', on));
  const press = (id: string, key: string, mods: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods });
    row(id).dispatchEvent(e);
    return e;
  };
  return { on, row, press };
}

describe('row keys (notebooks, sections)', () => {
  it('Alt+Shift+Up and Down step the row; Shift+F10 and the menu key open its menu; F2 renames', () => {
    const { on, row, press } = list();
    expect(press('b', 'ArrowUp', { altKey: true, shiftKey: true }).defaultPrevented).toBe(true);
    press('b', 'ArrowDown', { altKey: true, shiftKey: true });
    expect(on.step.mock.calls).toEqual([[-1], [1]]);
    press('b', 'F10', { shiftKey: true });
    press('c', 'ContextMenu');
    expect(on.menu.mock.calls).toEqual([[row('b')], [row('c')]]);
    expect(press('a', 'F2').defaultPrevented).toBe(true);
    expect(on.rename).toHaveBeenCalledTimes(1);
  });

  it('Up and Down move focus between rows, not past the ends; other keys are left alone', () => {
    const { on, row, press } = list();
    row('a').focus();
    press('a', 'ArrowDown');
    expect(document.activeElement).toBe(row('b'));
    press('b', 'ArrowUp');
    press('a', 'ArrowUp');
    expect(document.activeElement).toBe(row('a'));
    expect(press('a', 'Enter').defaultPrevented).toBe(false);
    expect(press('a', 'ArrowDown', { ctrlKey: true, altKey: true, shiftKey: true }).defaultPrevented).toBe(true);
    expect(on.step).not.toHaveBeenCalled();
  });

  it('Home and End go to the first and last row', () => {
    const { row, press } = list();
    row('b').focus();
    expect(press('b', 'End').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(row('c'));
    press('c', 'Home');
    expect(document.activeElement).toBe(row('a'));
  });
});

describe('a list’s one tab stop', () => {
  it('the row focused last, else the open one, else the first; a row gone is no stop', () => {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(tabStop(rows, 'c', 'b')).toBe('c');
    expect(tabStop(rows, null, 'b')).toBe('b');
    expect(tabStop(rows, 'gone', 'also-gone')).toBe('a');
    expect(tabStop([], 'a', 'b')).toBeNull();
  });
});
