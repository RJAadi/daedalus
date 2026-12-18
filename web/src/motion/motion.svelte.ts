/**
 * Settings → Motion, applied once for the whole page. `data-motion` on <html>
 * is "reduced" or "full", and every reduced-motion rule in the CSS hangs off
 * `:root[data-motion='reduced']`; scripts read `motion.reduced`. Nothing else
 * asks the OS.
 *
 * - "full" animates even when the OS asks for reduced motion;
 * - "reduced" and "off" still the page whatever the OS says;
 * - "system" follows `prefers-reduced-motion`, and its changes while open.
 */

import type { Settings } from '@daedalus/shared';
import { reducedMotion } from './tokens.ts';

type MotionSetting = Settings['display']['motion'];

/** Whether motion is reduced right now, for scripts (the CSS reads `data-motion` on the root). */
export const motion = $state({ reduced: false });

const OS_QUERY = '(prefers-reduced-motion: reduce)';

let setting: MotionSetting = 'system';
let os: MediaQueryList | null = null;

function apply(): void {
  const reduced = reducedMotion(setting, os?.matches ?? false);
  motion.reduced = reduced;
  document.documentElement.dataset.motion = reduced ? 'reduced' : 'full';
}

/** Apply a Motion setting to the page, and keep "system" in step with the OS (one listener per page). */
export function applyMotion(next: MotionSetting): void {
  setting = next;
  if (!os && typeof window.matchMedia === 'function') {
    os = window.matchMedia(OS_QUERY);
    os.addEventListener('change', apply);
  }
  apply();
}
