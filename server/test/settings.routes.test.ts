import { describe, it, expect } from 'vitest';
import { makeApp } from './helpers.ts';
import { seed } from '../src/seed.ts';
import type { ServerEvent } from '@daedalus/shared';

describe('settings routes', () => {
  it('GET /api/settings returns current settings', async () => {
    const { app, db, clock, close } = makeApp();
    await seed(db, clock);

    const response = await app.inject({
      method: 'GET',
      url: '/api/settings',
    });

    expect(response.statusCode).toBe(200);
    const settings = response.json();
    expect(settings.theme).toBeDefined();
    expect(settings.editor).toBeDefined();
    expect(settings.security).toBeDefined();

    await close();
  });

  it('PATCH /api/settings deep-merges and returns merged settings', async () => {
    const { app, db, clock, close } = makeApp();
    await seed(db, clock);

    const response = await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: { 'content-type': 'application/json' },
      payload: {
        theme: { mode: 'dark' },
        editor: { lineNumbers: true },
      },
    });

    expect(response.statusCode).toBe(200);
    const updated = response.json();
    expect(updated.theme.mode).toBe('dark');
    expect(updated.theme.preset).toBe('communication'); // unchanged
    expect(updated.editor.lineNumbers).toBe(true);
    expect(updated.editor.snap).toBe(true); // unchanged

    await close();
  });

  it('PATCH /api/settings validates and returns 400 for invalid data', async () => {
    const { app, db, clock, close } = makeApp();
    await seed(db, clock);

    const response = await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: { 'content-type': 'application/json' },
      payload: {
        theme: { mode: 'invalid' },
      },
    });

    expect(response.statusCode).toBe(400);
    const error = response.json();
    expect(error.error).toBe('invalid');
    expect(error.issues).toBeDefined();

    await close();
  });

  it('PATCH /api/settings emits settings event', async () => {
    const { app, db, bus, clock, close } = makeApp();
    await seed(db, clock);

    const events: ServerEvent[] = [];
    bus.subscribe((event) => events.push(event));

    const response = await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: { 'content-type': 'application/json' },
      payload: {
        theme: { mode: 'dark' },
      },
    });

    expect(response.statusCode).toBe(200);
    const settingsEvent = events.find((e) => e.type === 'settings');
    expect(settingsEvent).toBeDefined();
    expect(settingsEvent?.type).toBe('settings');
    if (settingsEvent?.type === 'settings') {
      expect(settingsEvent.data.theme.mode).toBe('dark');
    }

    await close();
  });

  it('PATCH /api/settings validates sessionDays range (1-365)', async () => {
    const { app, db, clock, close } = makeApp();
    await seed(db, clock);

    // Invalid values
    for (const sessionDays of [0, -1, 366, 1.5]) {
      const response = await app.inject({
        method: 'PATCH',
        url: '/api/settings',
        headers: { 'content-type': 'application/json' },
        payload: { security: { sessionDays } },
      });
      expect(response.statusCode, `sessionDays ${sessionDays}`).toBe(400);
      expect(response.json().error).toBe('invalid');
    }

    // Valid values
    for (const sessionDays of [1, 365]) {
      const response = await app.inject({
        method: 'PATCH',
        url: '/api/settings',
        headers: { 'content-type': 'application/json' },
        payload: { security: { sessionDays } },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().security.sessionDays).toBe(sessionDays);
    }

    await close();
  });
});
