/**
 * The keys on a notebook's or a section's row (its button):
 *
 * - Alt+Shift+Up / Down: move the row one place (`step`);
 * - Shift+F10 or the menu key: its menu, hanging from the row (`menu`);
 * - F2: rename it in place (`rename`);
 * - Up / Down: focus the row above or below (`rows` picks the rows in `list`).
 */

export interface RowKeyActions {
  step(step: -1 | 1): void;
  menu(anchor: HTMLElement): void;
  rename(): void;
}

export function rowKeys(e: KeyboardEvent, list: HTMLElement | undefined, rows: string, on: RowKeyActions): void {
  const row = e.currentTarget as HTMLElement;
  if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault();
    on.step(e.key === 'ArrowUp' ? -1 : 1);
  } else if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
    e.preventDefault();
    on.menu(row);
  } else if (e.key === 'F2') {
    e.preventDefault();
    on.rename();
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const all = Array.from(list?.querySelectorAll<HTMLElement>(rows) ?? []);
    all[all.indexOf(row) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
  }
}
