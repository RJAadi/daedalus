/**
 * App-wide shortcuts: `Ctrl+E` search, `Ctrl+Alt+N` (Mac: Ctrl+Option+N) a
 * new page, `Ctrl+\` navigation full → rail → hidden. They are chords, so they
 * work while a box is being typed in; inside a menu or dialog, which handle
 * their own keys, they are off. `Ctrl+N` stays the browser's (a new window).
 */

export type Shortcut = { kind: 'search' } | { kind: 'newPage' } | { kind: 'navCycle' };

export interface KeyLike {
  key: string;
  /** The physical key (`KeyN`), for a chord whose key the layout turns into a dead key or a symbol. */
  code?: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

export const isMac = (): boolean => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

type ShortcutKind = Shortcut['kind'];

const LABELS: Record<ShortcutKind, [pc: string, mac: string]> = {
  search: ['Ctrl+E', '⌘E'],
  newPage: ['Ctrl+Alt+N', '⌃⌥N'],
  navCycle: ['Ctrl+\\', '⌘\\'],
};

const ARIA: Record<ShortcutKind, [pc: string, mac: string]> = {
  search: ['Control+E', 'Meta+E'],
  newPage: ['Control+Alt+N', 'Control+Alt+N'],
  navCycle: ['Control+\\', 'Meta+\\'],
};

/** A shortcut as the platform writes it, for hints and tooltips. */
export function shortcutLabel(kind: ShortcutKind, mac = isMac()): string {
  return LABELS[kind][mac ? 1 : 0];
}

/** A shortcut for `aria-keyshortcuts`. */
export function keyShortcuts(kind: ShortcutKind, mac = isMac()): string {
  return ARIA[kind][mac ? 1 : 0];
}

/** The shortcut a key press means, or null when it is the browser's (or the editor's, or nobody's). */
export function shortcutFor(e: KeyLike, mac = isMac()): Shortcut | null {
  const key = e.key;
  // Ctrl+Alt+N; AltGr is Ctrl+Alt on Windows, so a letter it types (ń) is typing, not the shortcut
  if (e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey) {
    if (key === 'n' || key === 'N' || (e.code === 'KeyN' && !/^\p{L}$/u.test(key))) return { kind: 'newPage' };
    return null;
  }
  const command = mac ? e.metaKey || e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!command || e.altKey || e.shiftKey) return null;
  if (key === 'e' || key === 'E') return { kind: 'search' };
  if (key === '\\' || e.code === 'Backslash') return { kind: 'navCycle' };
  return null;
}

/** A field being typed in: any input, a textarea, a select, or editable content. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return true;
  return !!target.closest('[contenteditable]:not([contenteditable="false"])');
}

/** Menus, popovers and dialogs handle their own keys. */
const LAYER = '[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]';

export interface ShortcutHost {
  search(): void;
  newPage(): void;
  navCycle(): void;
}

/** Listen for the shortcuts; returns the function that stops listening. */
export function installShortcuts(host: ShortcutHost, doc: Document = document): () => void {
  const win = doc.defaultView ?? window;
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    const shortcut = shortcutFor(e);
    if (!shortcut) return;
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest(LAYER)) return;
    e.preventDefault();
    host[shortcut.kind]();
  };
  win.addEventListener('keydown', onKey);
  return () => win.removeEventListener('keydown', onKey);
}
