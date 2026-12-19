import { describe, expect, it, vi } from 'vitest';
import { installShortcuts, isTyping, keyShortcuts, shortcutFor, shortcutLabel } from '../src/lib/keyboard.ts';

describe('shortcuts', () => {
  it('Ctrl+E searches, Ctrl+F finds on the page, Ctrl+Alt+N makes a page, Ctrl+\\ hides or shows the navigation', () => {
    expect(shortcutFor({ key: 'e', ctrlKey: true }, false)).toEqual({ kind: 'search' });
    expect(shortcutFor({ key: 'f', ctrlKey: true }, false)).toEqual({ kind: 'find' });
    expect(shortcutFor({ key: 'F', ctrlKey: true }, false)).toEqual({ kind: 'find' });
    expect(shortcutFor({ key: 'n', code: 'KeyN', ctrlKey: true, altKey: true }, false)).toEqual({ kind: 'newPage' });
    expect(shortcutFor({ key: '\\', code: 'Backslash', ctrlKey: true }, false)).toEqual({ kind: 'toggleNav' });
  });

  it('Ctrl+Alt+] and Ctrl+Alt+[ nest and un-nest; a bracket AltGr types from another key is typing', () => {
    expect(shortcutFor({ key: ']', code: 'BracketRight', ctrlKey: true, altKey: true }, false)).toEqual({ kind: 'nestPage' });
    expect(shortcutFor({ key: '[', code: 'BracketLeft', ctrlKey: true, altKey: true }, false)).toEqual({ kind: 'unnestPage' });
    // German AltGr+9 types ]; AltGr on the bracket key types ~
    expect(shortcutFor({ key: ']', code: 'Digit9', ctrlKey: true, altKey: true }, false)).toBeNull();
    expect(shortcutFor({ key: '~', code: 'BracketRight', ctrlKey: true, altKey: true }, false)).toBeNull();
    // Mac Ctrl+Option+]: Option turns the key into a quote mark, the physical key decides
    expect(shortcutFor({ key: '‘', code: 'BracketRight', ctrlKey: true, altKey: true }, true)).toEqual({ kind: 'nestPage' });
    expect(shortcutFor({ key: ']', code: 'BracketRight', ctrlKey: true }, false)).toBeNull();
  });

  it('leaves Ctrl+N to the browser and plain keys to typing', () => {
    expect(shortcutFor({ key: 'n', ctrlKey: true }, false)).toBeNull();
    expect(shortcutFor({ key: 'e' }, false)).toBeNull();
    expect(shortcutFor({ key: 'E', ctrlKey: true, shiftKey: true }, false)).toBeNull();
    expect(shortcutFor({ key: 'f' }, false)).toBeNull();
    expect(shortcutFor({ key: 'f', ctrlKey: true, shiftKey: true }, false)).toBeNull();
    expect(shortcutFor({ key: 'f', ctrlKey: true, altKey: true }, false)).toBeNull();
  });

  it('a letter AltGr types is typing; a dead key on the N key is still the chord (Mac Ctrl+Option+N)', () => {
    expect(shortcutFor({ key: 'ń', code: 'KeyN', ctrlKey: true, altKey: true }, false)).toBeNull();
    expect(shortcutFor({ key: 'Dead', code: 'KeyN', ctrlKey: true, altKey: true }, true)).toEqual({ kind: 'newPage' });
  });

  it('names each shortcut as the platform writes it, and for aria-keyshortcuts', () => {
    const kinds = ['search', 'find', 'newPage', 'nestPage', 'unnestPage', 'toggleNav'] as const;
    expect(kinds.map((k) => shortcutLabel(k, false))).toEqual(['Ctrl+E', 'Ctrl+F', 'Ctrl+Alt+N', 'Ctrl+Alt+]', 'Ctrl+Alt+[', 'Ctrl+\\']);
    expect(kinds.map((k) => shortcutLabel(k, true))).toEqual(['⌘E', '⌘F', '⌃⌥N', '⌃⌥]', '⌃⌥[', '⌘\\']);
    expect(keyShortcuts('search', false)).toBe('Control+E');
    expect(keyShortcuts('search', true)).toBe('Meta+E');
    expect(keyShortcuts('find', false)).toBe('Control+F');
    expect(keyShortcuts('find', true)).toBe('Meta+F');
    expect(keyShortcuts('newPage', true)).toBe('Control+Alt+N');
    expect(keyShortcuts('toggleNav', false)).toBe('Control+\\');
  });

  it('takes Cmd for Ctrl on a Mac; there Ctrl+E and Ctrl+F stay the text fields’ (end of line, forward a character)', () => {
    expect(shortcutFor({ key: 'e', metaKey: true }, true)).toEqual({ kind: 'search' });
    expect(shortcutFor({ key: 'f', metaKey: true }, true)).toEqual({ kind: 'find' });
    expect(shortcutFor({ key: 'e', metaKey: true }, false)).toBeNull();
    expect(shortcutFor({ key: 'f', metaKey: true }, false)).toBeNull();
    expect(shortcutFor({ key: 'e', ctrlKey: true }, true)).toBeNull();
    expect(shortcutFor({ key: 'f', ctrlKey: true }, true)).toBeNull();
    expect(shortcutFor({ key: 'e', ctrlKey: true, metaKey: true }, true)).toBeNull();
  });

  it('knows a field being typed in', () => {
    document.body.innerHTML = '<input id="i"><div contenteditable="true"><p id="p">x</p></div><div contenteditable="false" id="f"></div>';
    expect(isTyping(document.getElementById('i'))).toBe(true);
    expect(isTyping(document.getElementById('p'))).toBe(true);
    expect(isTyping(document.getElementById('f'))).toBe(false);
    expect(isTyping(document.body)).toBe(false);
  });

  it('runs the host while installed, outside menus and dialogs', () => {
    document.body.innerHTML = '<div role="dialog"><button id="in">x</button></div><button id="out">y</button>';
    let pageOpen = false;
    const host = { search: vi.fn(), find: vi.fn(() => pageOpen), newPage: vi.fn(), nestPage: vi.fn(), unnestPage: vi.fn(), toggleNav: vi.fn() };
    const stop = installShortcuts(host);
    const press = (id: string, key = 'e') => {
      const e = new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true });
      document.getElementById(id)!.dispatchEvent(e);
      return e;
    };
    expect(press('out').defaultPrevented).toBe(true);
    expect(press('in').defaultPrevented).toBe(false);
    // Ctrl+F with no page open is the browser's own find
    expect(press('out', 'f').defaultPrevented).toBe(false);
    pageOpen = true;
    expect(press('out', 'f').defaultPrevented).toBe(true);
    stop();
    press('out');
    expect(host.search).toHaveBeenCalledTimes(1);
    expect(host.find).toHaveBeenCalledTimes(2);
  });
});
