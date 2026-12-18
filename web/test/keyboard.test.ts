import { describe, expect, it, vi } from 'vitest';
import { installShortcuts, isTyping, keyShortcuts, shortcutFor, shortcutLabel } from '../src/lib/keyboard.ts';

describe('shortcuts', () => {
  it('Ctrl+E searches, Ctrl+Alt+N makes a page, Ctrl+\\ cycles the navigation', () => {
    expect(shortcutFor({ key: 'e', ctrlKey: true }, false)).toEqual({ kind: 'search' });
    expect(shortcutFor({ key: 'n', code: 'KeyN', ctrlKey: true, altKey: true }, false)).toEqual({ kind: 'newPage' });
    expect(shortcutFor({ key: '\\', code: 'Backslash', ctrlKey: true }, false)).toEqual({ kind: 'navCycle' });
  });

  it('leaves Ctrl+N to the browser and plain keys to typing', () => {
    expect(shortcutFor({ key: 'n', ctrlKey: true }, false)).toBeNull();
    expect(shortcutFor({ key: 'e' }, false)).toBeNull();
    expect(shortcutFor({ key: 'E', ctrlKey: true, shiftKey: true }, false)).toBeNull();
  });

  it('a letter AltGr types is typing; a dead key on the N key is still the chord (Mac Ctrl+Option+N)', () => {
    expect(shortcutFor({ key: 'ń', code: 'KeyN', ctrlKey: true, altKey: true }, false)).toBeNull();
    expect(shortcutFor({ key: 'Dead', code: 'KeyN', ctrlKey: true, altKey: true }, true)).toEqual({ kind: 'newPage' });
  });

  it('names each shortcut as the platform writes it, and for aria-keyshortcuts', () => {
    expect(['search', 'newPage', 'navCycle'].map((k) => shortcutLabel(k as 'search', false))).toEqual(['Ctrl+E', 'Ctrl+Alt+N', 'Ctrl+\\']);
    expect(['search', 'newPage', 'navCycle'].map((k) => shortcutLabel(k as 'search', true))).toEqual(['⌘E', '⌃⌥N', '⌘\\']);
    expect(keyShortcuts('search', false)).toBe('Control+E');
    expect(keyShortcuts('search', true)).toBe('Meta+E');
    expect(keyShortcuts('newPage', true)).toBe('Control+Alt+N');
    expect(keyShortcuts('navCycle', false)).toBe('Control+\\');
  });

  it('takes Cmd for Ctrl on a Mac', () => {
    expect(shortcutFor({ key: 'e', metaKey: true }, true)).toEqual({ kind: 'search' });
    expect(shortcutFor({ key: 'e', metaKey: true }, false)).toBeNull();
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
    const host = { search: vi.fn(), newPage: vi.fn(), navCycle: vi.fn() };
    const stop = installShortcuts(host);
    const press = (id: string) => {
      const e = new KeyboardEvent('keydown', { key: 'e', ctrlKey: true, bubbles: true, cancelable: true });
      document.getElementById(id)!.dispatchEvent(e);
      return e;
    };
    expect(press('out').defaultPrevented).toBe(true);
    expect(press('in').defaultPrevented).toBe(false);
    stop();
    press('out');
    expect(host.search).toHaveBeenCalledTimes(1);
  });
});
