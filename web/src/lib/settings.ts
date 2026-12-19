/**
 * A change to the settings, as PATCH /api/settings takes it: any keys of any
 * group, merged over the settings group by group, as the server does.
 */

import type { Settings } from '@daedalus/shared';

export type SettingsChange = { [G in keyof Settings]?: Partial<Settings[G]> };

/** `change` over `base`, group by group; `base` is left as it is. */
export function mergeSettings(base: Settings, change: SettingsChange): Settings {
  const merged = { ...base } as Record<string, unknown>;
  for (const [group, values] of Object.entries(change)) {
    if (!values) continue;
    merged[group] = { ...(base[group as keyof Settings] as object), ...values };
  }
  return merged as unknown as Settings;
}
