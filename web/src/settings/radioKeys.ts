/**
 * The keys of a group of tiles that act as radio buttons (themes, page
 * backgrounds): the chosen tile is the group's one Tab stop, and the arrow
 * keys (and Home, End) move the choice and the focus along the group,
 * wrapping at the ends, as a radio group does.
 */

/** Handle a key on tile `i` of `count`; `pick` chooses one. Returns whether it was the group's key. */
export function radioKeys(e: KeyboardEvent, i: number, count: number, pick: (to: number) => void): boolean {
  const last = count - 1;
  const forward = e.key === 'ArrowRight' || e.key === 'ArrowDown';
  const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
  const to = forward ? (i === last ? 0 : i + 1) : back ? (i === 0 ? last : i - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? last : -1;
  if (to < 0) return false;
  e.preventDefault();
  pick(to);
  const group = (e.currentTarget as HTMLElement).closest('[role="radiogroup"]');
  group?.querySelectorAll<HTMLElement>('[role="radio"]')[to]?.focus();
  return true;
}
