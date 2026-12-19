/**
 * App-wide shortcuts: `Ctrl+E` search, `Ctrl+F` find on the open page,
 * `Ctrl+Alt+N` (Mac: Ctrl+Option+N) a new page after the open one,
 * `Ctrl+Alt+]` and `Ctrl+Alt+[` nest and un-nest the open page, `Ctrl+\`
 * hides the navigation or shows it again as it was (the drawer or the rail).
 * They are chords, so they work while a box is being typed in; inside a menu
 * or dialog, which handle their own keys, they are off. `Ctrl+N` stays the
 * browser's (a new window), and so does `Ctrl+F` while no page is open.
 *
 * On a Mac search and find are ⌘E and ⌘F only: Ctrl+E and Ctrl+F are its
 * text fields' own keys there (end of line, forward a character).
 */

export type Shortcut =
  | { kind: 'search' }
  | { kind: 'find' }
  | { kind: 'newPage' }
  | { kind: 'nestPage' }
  | { kind: 'unnestPage' }
  | { kind: 'toggleNav' };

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
  find: ['Ctrl+F', '⌘F'],
  newPage: ['Ctrl+Alt+N', '⌃⌥N'],
  nestPage: ['Ctrl+Alt+]', '⌃⌥]'],
  unnestPage: ['Ctrl+Alt+[', '⌃⌥['],
  toggleNav: ['Ctrl+\\', '⌘\\'],
};

const ARIA: Record<ShortcutKind, [pc: string, mac: string]> = {
  search: ['Control+E', 'Meta+E'],
  find: ['Control+F', 'Meta+F'],
  newPage: ['Control+Alt+N', 'Control+Alt+N'],
  nestPage: ['Control+Alt+]', 'Control+Alt+]'],
  unnestPage: ['Control+Alt+[', 'Control+Alt+['],
  toggleNav: ['Control+\\', 'Meta+\\'],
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
    const bracket = bracketOf(e, mac);
    if (bracket === ']') return { kind: 'nestPage' };
    if (bracket === '[') return { kind: 'unnestPage' };
    return null;
  }
  if (e.altKey || e.shiftKey) return null;
  // ⌘ alone on a Mac (its Ctrl+E and Ctrl+F are editing keys); Ctrl alone elsewhere
  const strict = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (strict && (key === 'e' || key === 'E')) return { kind: 'search' };
  if (strict && (key === 'f' || key === 'F')) return { kind: 'find' };
  const command = mac ? e.metaKey || e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (command && (key === '\\' || e.code === 'Backslash')) return { kind: 'toggleNav' };
  return null;
}

/**
 * The bracket of a Ctrl+Alt chord. On a Mac, Option turns the key into
 * another character, so the physical key decides. Elsewhere Ctrl+Alt is also
 * AltGr, which types brackets from other keys on many layouts (German AltGr+9
 * is `]`) and other characters from the bracket keys: only the bracket typed
 * on its own key is the chord.
 */
function bracketOf(e: KeyLike, mac: boolean): ']' | '[' | null {
  const byCode = e.code === 'BracketRight' ? ']' : e.code === 'BracketLeft' ? '[' : null;
  if (mac) return byCode;
  const key = e.key === ']' || e.key === '[' ? e.key : null;
  return key && (e.code === undefined || byCode === key) ? key : null;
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
  /** False when there is nothing to find on (no page open): the browser's own find then. */
  find(): boolean;
  newPage(): void;
  nestPage(): void;
  unnestPage(): void;
  toggleNav(): void;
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
    if (host[shortcut.kind]() === false) return;
    e.preventDefault();
  };
  win.addEventListener('keydown', onKey);
  return () => win.removeEventListener('keydown', onKey);
}
