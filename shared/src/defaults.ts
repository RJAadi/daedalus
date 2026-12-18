import type { Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
  theme: {
    preset: 'communication',
    mode: 'auto',
    highContrast: false,
    customKey: null,
  },
  display: {
    motion: 'system',
  },
  page: {
    background: 'plain',
    codeFontSize: 14,
  },
  editor: {
    snap: true,
    indentWidth: 4,
    lineNumbers: false,
    spellcheck: true,
  },
  trash: {
    retentionDays: 30,
  },
  backup: {
    schedule: 'daily',
    at: '03:00',
    retention: 14,
  },
  security: {
    sessionDays: 30,
  },
};
