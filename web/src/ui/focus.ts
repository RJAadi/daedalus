/**
 * Keeping keyboard focus inside a modal surface (a dialog, a popover).
 */

/**
 * Tab and Shift+Tab stay inside `container`: focus steps through the elements
 * matching `selector` (and `keep`, when given) in document order and wraps at
 * either end. From outside that list, Tab goes to the first and Shift+Tab to
 * the last. With none to step through, the container itself takes focus.
 * Returns whether it handled the key (only Tab).
 */
export function trapTab(
  e: KeyboardEvent,
  container: HTMLElement,
  selector: string,
  keep: (el: HTMLElement) => boolean = () => true
): boolean {
  if (e.key !== 'Tab') return false;
  e.preventDefault();
  const list = Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(keep);
  if (!list.length) {
    container.focus();
    return true;
  }
  const i = list.indexOf(document.activeElement as HTMLElement);
  const next = e.shiftKey ? (i <= 0 ? list.length - 1 : i - 1) : i < 0 || i === list.length - 1 ? 0 : i + 1;
  list[next].focus();
  return true;
}
