/**
 * The page keeps the look the settings give it: whenever the theme (preset,
 * custom key, mode, high contrast) or Motion changes — here, or in another
 * tab, whose change arrives as a `settings` event — it is applied again at
 * once. While Settings → Appearance previews a theme it hasn't saved
 * (`themePreview`), that shows instead, until the section clears it.
 */

import type { Settings } from '@daedalus/shared';
import type { AppState } from '../lib/state.svelte.ts';
import { applyTheme } from './apply.ts';
import { applyMotion } from '../motion/motion.svelte.ts';

/** A theme shown but not saved (Settings → Appearance → Custom), or null. */
export const themePreview = $state<{ theme: Settings['theme'] | null }>({ theme: null });

/** Follow `app`'s appearance settings (and the preview) until the returned function is called. */
export function followAppearance(app: AppState): () => void {
  return $effect.root(() => {
    $effect(() => {
      applyTheme($state.snapshot(themePreview.theme ?? app.settings.theme) as Settings['theme']);
    });
    // Settings → Motion, for the whole page (data-motion on the root)
    $effect(() => applyMotion(app.settings.display.motion));
  });
}
