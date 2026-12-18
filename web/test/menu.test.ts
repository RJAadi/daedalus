import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import Menu, { type MenuEntry } from '../src/ui/Menu.svelte';
import { placeMenu, typeaheadIndex } from '../src/ui/menuNav.ts';

afterEach(() => {
  document.body.innerHTML = '';
});

const VIEW = { w: 1440, h: 900 };
const SIZE = { w: 232, h: 480 };

describe('menu placement', () => {
  it('opens at the pointer, flipping left and up at the window edges', () => {
    expect(placeMenu({ kind: 'point', x: 300, y: 200 }, SIZE, VIEW)).toEqual({ left: 300, top: 200, origin: 'top left' });
    // Too close to the right edge: it opens to the left of the pointer
    expect(placeMenu({ kind: 'point', x: 1300, y: 200 }, SIZE, VIEW)).toEqual({ left: 1068, top: 200, origin: 'top right' });
    // Too close to the bottom: it opens upwards
    expect(placeMenu({ kind: 'point', x: 300, y: 800 }, SIZE, VIEW)).toEqual({ left: 300, top: 320, origin: 'bottom left' });
    // No room either way: it stays in the window
    expect(placeMenu({ kind: 'point', x: 300, y: 300 }, { w: 232, h: 700 }, VIEW)).toEqual({ left: 300, top: 192, origin: 'top left' });
  });

  it('opens a submenu beside its item, on the other side when there is no room', () => {
    const rect = { left: 400, right: 632, top: 300, bottom: 344 };
    expect(placeMenu({ kind: 'sub', rect }, { w: 200, h: 200 }, VIEW)).toEqual({ left: 636, top: 294, origin: 'top left' });
    const edge = { left: 1100, right: 1332, top: 300, bottom: 344 };
    expect(placeMenu({ kind: 'sub', rect: edge }, { w: 200, h: 200 }, VIEW)).toEqual({ left: 896, top: 294, origin: 'top right' });
    const low = { left: 400, right: 632, top: 800, bottom: 844 };
    expect(placeMenu({ kind: 'sub', rect: low }, { w: 200, h: 200 }, VIEW).top).toBe(692);
  });

  it('hangs under its anchor, right-aligned, or above it near the bottom', () => {
    const rect = { left: 900, right: 940, top: 90, bottom: 130 };
    expect(placeMenu({ kind: 'anchor', rect }, { w: 232, h: 200 }, VIEW)).toEqual({ left: 708, top: 134, origin: 'top right' });
    const low = { left: 900, right: 940, top: 800, bottom: 840 };
    expect(placeMenu({ kind: 'anchor', rect: low }, { w: 232, h: 200 }, VIEW)).toEqual({ left: 708, top: 596, origin: 'bottom right' });
  });
});

describe('menu type-ahead', () => {
  const labels = ['Rename', 'New subpage', 'Nest', 'Move to…', 'Print', 'Paste', 'Duplicate'];
  it('jumps to the next item starting with the typed letters', () => {
    expect(typeaheadIndex(labels, -1, 'p')).toBe(4);
    // The same letter again cycles through the matches
    expect(typeaheadIndex(labels, 4, 'p')).toBe(5);
    expect(typeaheadIndex(labels, 5, 'p')).toBe(4);
    // Pressed again quickly, the letters build up "pp": still a cycle, not a prefix
    expect(typeaheadIndex(labels, 4, 'pp')).toBe(5);
    // More letters narrow the match, keeping the current item while it still fits
    expect(typeaheadIndex(labels, 4, 'pa')).toBe(5);
    expect(typeaheadIndex(labels, 0, 'nes')).toBe(2);
    expect(typeaheadIndex(labels, 0, 'x')).toBe(-1);
  });
});

describe('the menu', () => {
  function entries(log: string[]): MenuEntry[] {
    return [
      { kind: 'header', text: 'Welcome to Daedalus', sub: 'My notebook · Quick notes' },
      { kind: 'item', label: 'Rename', icon: 'edit', hint: 'F2', onselect: () => log.push('rename') },
      { kind: 'item', label: 'New subpage', icon: 'add', disabled: true, onselect: () => log.push('subpage') },
      {
        kind: 'item',
        label: 'Background',
        icon: 'tune',
        submenu: [
          { kind: 'item', label: 'Plain', checked: false, onselect: () => log.push('plain') },
          { kind: 'item', label: 'Dots', checked: true, onselect: () => log.push('dots') },
        ],
      },
      { kind: 'separator' },
      { kind: 'item', label: 'Delete', icon: 'delete', danger: true, onselect: () => log.push('delete') },
    ];
  }

  const focused = () => (document.activeElement as HTMLElement).textContent?.trim();
  const key = (k: string) => fireEvent.keyDown(document.activeElement!, { key: k });

  it('opens at a point, moves with the arrows past disabled items, opens and leaves a submenu, and closes on Escape', async () => {
    const log: string[] = [];
    const back = document.body.appendChild(document.createElement('button'));
    const onclose = vi.fn();
    render(Menu, { props: { at: { x: 100, y: 100 }, entries: entries(log), label: 'Page options', focusFirst: true, returnFocus: back, onclose } });
    await tick();
    await tick();
    const menu = document.querySelector<HTMLElement>('.menu')!;
    expect(menu.parentElement).toBe(document.body);
    expect(focused()).toContain('Rename');
    expect(menu.querySelector('.mi-k')?.textContent).toBe('F2');

    await key('ArrowDown');
    expect(focused()).toContain('Background');
    await key('ArrowRight');
    await tick();
    expect(document.querySelectorAll('.menu')).toHaveLength(2);
    // A radio submenu starts on its current choice
    expect(focused()).toContain('Dots');
    await key('ArrowLeft');
    await tick();
    expect(document.querySelectorAll('.menu')).toHaveLength(1);
    expect(focused()).toContain('Background');

    // Type-ahead: "d" finds Delete
    await key('d');
    expect(focused()).toContain('Delete');

    await key('Escape');
    expect(onclose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(back);
    expect(log).toEqual([]);
  });

  it('runs a submenu item and closes the whole menu, returning focus', async () => {
    const log: string[] = [];
    const back = document.body.appendChild(document.createElement('button'));
    const onclose = vi.fn();
    render(Menu, { props: { at: { x: 100, y: 100 }, entries: entries(log), label: 'Page options', focusFirst: false, returnFocus: back, onclose } });
    await tick();
    // Opened by the pointer: the menu itself has focus, and nothing is chosen yet
    expect(document.activeElement?.classList.contains('menu')).toBe(true);
    const background = Array.from(document.querySelectorAll<HTMLElement>('.mi')).find((b) => b.textContent?.includes('Background'))!;
    await fireEvent.click(background);
    await tick();
    const dots = Array.from(document.querySelectorAll<HTMLElement>('.mi')).find((b) => b.textContent?.includes('Dots'))!;
    expect(dots.getAttribute('aria-checked')).toBe('true');
    await fireEvent.click(dots);
    expect(log).toEqual(['dots']);
    expect(onclose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(back);

    // A disabled item does nothing
    const subpage = Array.from(document.querySelectorAll<HTMLElement>('.mi')).find((b) => b.textContent?.includes('New subpage'));
    if (subpage) await fireEvent.click(subpage);
    expect(log).toEqual(['dots']);
  });

  it('closes on a press outside, but not on a press inside its submenu', async () => {
    const onclose = vi.fn();
    render(Menu, { props: { at: { x: 100, y: 100 }, entries: entries([]), label: 'Page options', onclose } });
    await tick();
    const background = Array.from(document.querySelectorAll<HTMLElement>('.mi')).find((b) => b.textContent?.includes('Background'))!;
    await fireEvent.click(background);
    await tick();
    const sub = document.querySelectorAll<HTMLElement>('.menu')[1];
    await fireEvent.pointerDown(sub.querySelector('.mi')!);
    expect(onclose).not.toHaveBeenCalled();
    await fireEvent.pointerDown(document.body);
    expect(onclose).toHaveBeenCalledTimes(1);
  });

  it('keeps focus on the same item when the entries are rebuilt around it, or on its neighbour when it goes', async () => {
    const log: string[] = [];
    const list = (paste: boolean, dup = true): MenuEntry[] => [
      { kind: 'item', id: 'rename', label: 'Rename', onselect: () => log.push('rename') },
      ...(paste ? [{ kind: 'item', id: 'paste', label: 'Paste', onselect: () => log.push('paste') } as MenuEntry] : []),
      ...(dup ? [{ kind: 'item', id: 'duplicate', label: 'Duplicate', onselect: () => log.push('duplicate') } as MenuEntry] : []),
      { kind: 'item', id: 'link', label: 'Copy link', onselect: () => log.push('link') },
    ];
    const { rerender } = render(Menu, { props: { at: { x: 100, y: 100 }, entries: list(false), label: 'Page options', onclose: vi.fn() } });
    await tick();
    const dup = Array.from(document.querySelectorAll<HTMLElement>('.mi')).find((b) => b.textContent?.includes('Duplicate'))!;
    dup.focus();

    // Paste appears above it (something was copied meanwhile): the row under focus is still Duplicate
    await rerender({ entries: list(true) });
    await tick();
    expect(focused()).toBe('Duplicate');
    expect(document.activeElement).toBe(dup);
    expect(Array.from(document.querySelectorAll('.mi')).map((b) => b.textContent?.trim())).toEqual(['Rename', 'Paste', 'Duplicate', 'Copy link']);
    await fireEvent.click(document.activeElement!);
    expect(log).toEqual(['duplicate']);
  });

  it('moves focus to the nearest row when the focused one goes', async () => {
    const list = (dup: boolean): MenuEntry[] => [
      { kind: 'item', id: 'rename', label: 'Rename' },
      ...(dup ? [{ kind: 'item', id: 'duplicate', label: 'Duplicate' } as MenuEntry] : []),
      { kind: 'item', id: 'link', label: 'Copy link' },
    ];
    const { rerender } = render(Menu, { props: { at: { x: 100, y: 100 }, entries: list(true), label: 'Page options', onclose: vi.fn() } });
    await tick();
    Array.from(document.querySelectorAll<HTMLElement>('.mi')).find((b) => b.textContent?.includes('Duplicate'))!.focus();
    await rerender({ entries: list(false) });
    await tick();
    expect(focused()).toBe('Copy link');
  });
});
