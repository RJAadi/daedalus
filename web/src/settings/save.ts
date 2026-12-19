/**
 * How Settings saves: every change goes out as it is made (a click, a toggle,
 * a field left) through `AppState.patchSettings`, shown at once; a refusal
 * takes it back and is said in the snackbar.
 */

import type { AppState } from '../lib/state.svelte.ts';
import type { SettingsChange } from '../lib/settings.ts';
import { snackbar } from '../ui/snackbar.svelte.ts';

/** Save a change; whether it was saved. */
export function saveSettings(app: AppState, change: SettingsChange): Promise<boolean> {
  return app.patchSettings(change).catch(() => {
    snackbar.show({ text: 'Couldn’t save that setting. Try again.' });
    return false;
  });
}

/** A field's check: a whole number from `min` to `max`, or why not. */
export function wholeNumber(min: number, max: number, unit: string): (text: string) => string | null {
  return (text) => {
    const n = Number(text.trim());
    return text.trim() !== '' && Number.isInteger(n) && n >= min && n <= max ? null : `A whole number of ${unit}, ${min} to ${max}`;
  };
}

/** A time of day typed as H:MM or HH:MM (24 h), as HH:MM; null when it isn't one. */
export function timeOfDay(text: string): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

/**
 * The steps a setting offers, with the value it holds added in numeric order
 * when that value isn't one of them (set through the API, or restored from a
 * backup), so the control still shows which is chosen.
 */
export function withCurrent(steps: readonly number[], current: number): readonly number[] {
  return steps.includes(current) ? steps : [...steps, current].sort((a, b) => a - b);
}
