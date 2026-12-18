/**
 * Theme presets: Communication, Teal, Sunset, Berry
 */

import { BRAND_RAMPS } from './fluent.ts';
import { rampFromKey } from './ramp.ts';

export type PresetKey = 'communication' | 'teal' | 'sunset' | 'berry' | 'custom';

export interface ThemePreset {
  name: string;
  keyColor: string;
  ramp: Record<number, string>;
}

export const PRESETS: Record<PresetKey, ThemePreset | null> = {
  communication: {
    name: 'Communication',
    keyColor: '#0f6cbd',
    ramp: BRAND_RAMPS.communication,
  },
  teal: {
    name: 'Teal',
    keyColor: '#037679',
    ramp: BRAND_RAMPS.teal,
  },
  sunset: {
    name: 'Sunset',
    keyColor: '#b6480e',
    ramp: BRAND_RAMPS.sunset,
  },
  berry: {
    name: 'Berry',
    keyColor: '#af33a1',
    ramp: BRAND_RAMPS.berry,
  },
  custom: null, // Generated on demand
};

/**
 * Get a preset ramp, or generate a custom one from a key color
 */
export function getPreset(key: PresetKey, customKey?: string): ThemePreset {
  if (key === 'custom' && customKey) {
    return {
      name: 'Custom',
      keyColor: customKey,
      ramp: rampFromKey(customKey),
    };
  }

  const preset = PRESETS[key];
  if (!preset) {
    // Fallback to communication
    return PRESETS.communication!;
  }

  return preset;
}
