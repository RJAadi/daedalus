import type { z } from 'zod';
import type { DatabaseSync } from '../db/db.ts';
import { DEFAULT_SETTINGS, type Settings, type SettingsPatchSchema } from '@daedalus/shared';

const SETTINGS_KEY = 'settings';

/** Stored settings, or a patch: any subset of the keys, as older rows and backups may have. */
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

/**
 * `stored` deep-merged over `defaults` (DEFAULT_SETTINGS unless given), so
 * every key is present, section by section.
 */
export function mergeWithDefaults(stored: SettingsPatch, defaults: Settings = DEFAULT_SETTINGS): Settings {
  const d = defaults;
  return {
    theme: { ...d.theme, ...stored.theme },
    display: { ...d.display, ...stored.display },
    page: { ...d.page, ...stored.page },
    editor: { ...d.editor, ...stored.editor },
    trash: { ...d.trash, ...stored.trash },
    backup: { ...d.backup, ...stored.backup },
    security: { ...d.security, ...stored.security },
  };
}

/**
 * Get settings, merging over defaults for any missing keys
 */
export function get(db: DatabaseSync): Settings {
  const row = db.prepare('SELECT value FROM setting WHERE key = ?').get(SETTINGS_KEY) as { value: string } | undefined;
  if (!row) return mergeWithDefaults({});
  return mergeWithDefaults(JSON.parse(row.value) as SettingsPatch);
}

/** Deep-merge `patch` over the current settings, store and return the result. */
export function patch(db: DatabaseSync, changes: SettingsPatch): Settings {
  const updated = mergeWithDefaults(changes, get(db));
  db.prepare(
    'INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(SETTINGS_KEY, JSON.stringify(updated));
  return updated;
}
