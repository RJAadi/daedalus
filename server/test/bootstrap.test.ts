import { describe, it, expect } from 'vitest';
import { makeApp, at } from './helpers.ts';
import * as notebooksRepo from '../src/repo/notebooks.ts';
import * as sectionsRepo from '../src/repo/sections.ts';
import * as pagesRepo from '../src/repo/pages.ts';
import * as trashRepo from '../src/repo/trash.ts';
import { seed } from '../src/seed.ts';
import type { Bootstrap } from '@daedalus/shared';

describe('bootstrap', () => {
  it('returns non-deleted notebooks, sections and pages, settings, drawioVersion 33.0.2, auth flags', async () => {
    const { app, db, clock, close } = makeApp();
    await seed(db, clock);

    // Create some items
    const nb1 = notebooksRepo.create(db, { name: 'Notebook 1', color: 'blue' }, at(0));
    const nb2 = notebooksRepo.create(db, { name: 'Notebook 2', color: 'green' }, at(0));
    const sec1 = sectionsRepo.create(db, { notebookId: nb1.id, name: 'Section 1', color: 'blue' }, at(0));
    const sec2 = sectionsRepo.create(db, { notebookId: nb1.id, name: 'Section 2', color: 'blue' }, at(0));
    const page1 = pagesRepo.create(db, { sectionId: sec1.id, title: 'Page 1' }, at(0));
    const page2 = pagesRepo.create(db, { sectionId: sec1.id, title: 'Page 2' }, at(0));

    // Trash one of each
    trashRepo.softDelete(db, 'notebook', nb2.id, at(1));
    trashRepo.softDelete(db, 'section', sec2.id, at(1));
    trashRepo.softDelete(db, 'page', page2.id, at(1));

    const response = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
    });

    expect(response.statusCode).toBe(200);
    const bootstrap = response.json<Bootstrap>();

    expect(bootstrap.drawioVersion).toBe('33.0.2');
    expect(bootstrap.version).toBe('0.1.0-test');
    expect(bootstrap.serverTime).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

    // Only live items
    expect(bootstrap.notebooks).toHaveLength(2); // the seeded "My notebook" + nb1, not nb2
    expect(bootstrap.notebooks.some((n) => n.id === nb1.id)).toBe(true);
    expect(bootstrap.notebooks.some((n) => n.id === nb2.id)).toBe(false);

    expect(bootstrap.sections).toHaveLength(2); // the seeded "Quick notes" + sec1, not sec2
    expect(bootstrap.sections.some((s) => s.id === sec1.id)).toBe(true);
    expect(bootstrap.pages).toHaveLength(2); // the seeded "Welcome to Daedalus" + page1, not page2
    expect(bootstrap.pages.some((p) => p.id === page1.id)).toBe(true);

    expect(bootstrap.settings).toBeDefined();
    expect(bootstrap.auth).toBeDefined();
    expect(bootstrap.auth.required).toBe(false);
    expect(bootstrap.auth.exposedWithoutPasscode).toBe(false); // HOST defaults to 127.0.0.1

    await close();
  });

  it('auth.required is true when passcode is set', async () => {
    const { app, db, clock, close } = makeApp();
    await seed(db, clock, 'test1234');

    // First login to get a session
    const loginResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: { passcode: 'test1234' },
    });
    expect(loginResponse.statusCode).toBe(200);
    const cookie = loginResponse.headers['set-cookie'];

    // Now get bootstrap with the session cookie
    const response = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
      headers: { cookie },
    });

    expect(response.statusCode).toBe(200);
    const bootstrap = response.json<Bootstrap>();
    expect(bootstrap.auth.required).toBe(true);
    expect(bootstrap.auth.exposedWithoutPasscode).toBe(false);

    await close();
  });

  it('auth.exposedWithoutPasscode is true when HOST is not loopback and no passcode', async () => {
    const { app, db, clock, close } = makeApp({ config: { host: '0.0.0.0' } });
    await seed(db, clock);

    const response = await app.inject({
      method: 'GET',
      url: '/api/bootstrap',
    });

    const bootstrap = response.json<Bootstrap>();
    expect(bootstrap.auth.required).toBe(false);
    expect(bootstrap.auth.exposedWithoutPasscode).toBe(true);

    await close();
  });
});
