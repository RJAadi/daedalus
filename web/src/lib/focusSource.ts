/**
 * How focus last came, on the root as `data-focus-by`: "key" when a key
 * was the last thing pressed before it moved (Tab, Escape, the arrows, a
 * shortcut), "pointer" when it was a press. The title and a box's text are
 * editable, so `:focus-visible` always matches on them; their keyboard
 * focus ring keys off this instead (app.css), and a click shows only their
 * hairline.
 */

export function installFocusSource(root: HTMLElement = document.documentElement): () => void {
  let by: 'key' | 'pointer' = 'pointer';
  const key = () => (by = 'key');
  const pointer = () => (by = 'pointer');
  const moved = () => (root.dataset.focusBy = by);
  document.addEventListener('keydown', key, true);
  document.addEventListener('pointerdown', pointer, true);
  document.addEventListener('focusin', moved, true);
  return () => {
    document.removeEventListener('keydown', key, true);
    document.removeEventListener('pointerdown', pointer, true);
    document.removeEventListener('focusin', moved, true);
  };
}
