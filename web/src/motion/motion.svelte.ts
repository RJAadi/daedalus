/**
 * Settings → Motion, applied once for the whole page. `data-motion` on <html>
 * is "full", "reduced" or "off", and every rule for the last two in the CSS
 * hangs off `:root[data-motion='reduced']` or `:root[data-motion='off']`;
 * scripts read `motion.reduced` (nothing moves or scales) and `motion.off`
 * (nothing fades either). Nothing else asks the OS.
 *
 * - "full" animates even when the OS asks for reduced motion;
 * - "reduced" keeps short fades and drops movement, whatever the OS says;
 * - "off" changes at once, whatever the OS says;
 * - "system" follows `prefers-reduced-motion` (reduce means "reduced"), and
 *   its changes while open.
 */

import type { Settings } from '@daedalus/shared';
import { motionLevel } from './tokens.ts';

type MotionSetting = Settings['display']['motion'];

/** Whether motion is reduced (or off) right now, and whether it is off, for scripts (the CSS reads `data-motion` on the root). */
export const motion = $state({ reduced: false, off: false });

const OS_QUERY = '(prefers-reduced-motion: reduce)';

let setting: MotionSetting = 'system';
let os: MediaQueryList | null = null;

function apply(): void {
  const level = motionLevel(setting, os?.matches ?? false);
  motion.reduced = level !== 'full';
  motion.off = level === 'off';
  document.documentElement.dataset.motion = level;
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
