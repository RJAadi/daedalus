/**
 * Where the diagram editor opens: the pinned draw.io web app the server
 * serves from /drawio/ on the app's own origin, in embed mode with the JSON
 * protocol. `stealth=1` and `plugins=0` keep it from fetching anything
 * outside the app (no plugins, no telemetry, no update checks);
 * `configure=1` makes it ask for its configuration before it starts;
 * `saveAndExit=1` adds "Save & Exit" beside "Save". Its theme follows the
 * page's light or dark mode (`dark=0|1`). The visible editor carries
 * `autosave=1`; the hidden one (render.ts) doesn't.
 */

export type EditorMode = 'light' | 'dark';

export const EDITOR_PATH = '/drawio/index.html';

export function editorUrl(mode: EditorMode, opts: { hidden?: boolean } = {}): string {
  const params = new URLSearchParams({
    embed: '1',
    proto: 'json',
    spin: '1',
    stealth: '1',
    plugins: '0',
    configure: '1',
    saveAndExit: '1',
    lang: 'en',
    ui: 'kennedy',
    dark: mode === 'dark' ? '1' : '0',
  });
  if (!opts.hidden) params.set('autosave', '1');
  return `${EDITOR_PATH}?${params}`;
}
