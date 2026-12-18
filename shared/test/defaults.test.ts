import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/defaults';

describe('DEFAULT_SETTINGS', () => {
  it('matches the spec', () => {
    expect(DEFAULT_SETTINGS.theme).toEqual({
      preset: 'communication',
      mode: 'auto',
      highContrast: false,
      customKey: null,
    });

    expect(DEFAULT_SETTINGS.display).toEqual({
      motion: 'system',
    });

    expect(DEFAULT_SETTINGS.page).toEqual({
      background: 'plain',
      codeFontSize: 14,
    });

    expect(DEFAULT_SETTINGS.editor).toEqual({
      snap: true,
      indentWidth: 4,
      lineNumbers: false,
      spellcheck: true,
    });

    expect(DEFAULT_SETTINGS.trash).toEqual({
      retentionDays: 30,
    });

    expect(DEFAULT_SETTINGS.backup).toEqual({
      schedule: 'daily',
      at: '03:00',
      retention: 14,
    });

    expect(DEFAULT_SETTINGS.security).toEqual({
      sessionDays: 30,
    });
  });
});
