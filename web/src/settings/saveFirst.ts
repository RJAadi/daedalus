/**
 * Before a restore: what this tab hasn't saved yet goes to the server first,
 * so the safety backup the server takes holds it. The restore waits for
 * those writes to settle, at most SAVE_FIRST_MS, and then says whether
 * anything is still unsaved (offline, refused, or still on its way): the
 * restore replaces that too.
 */

import type { Saver } from '../sync/saver.svelte.ts';

/** How long a restore waits for this tab's changes to be saved. */
export const SAVE_FIRST_MS = 10_000;

/** Send this tab's unsaved changes now and wait for them; true when something still isn't saved. */
export async function saveFirst(s: Pick<Saver, 'flush' | 'hasAnyPending'>, wait = SAVE_FIRST_MS): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([s.flush().catch(() => undefined), new Promise<void>((resolve) => (timer = setTimeout(resolve, wait)))]);
  clearTimeout(timer);
  return s.hasAnyPending();
}
