import { describe, it, expect } from 'vitest';
import { makeApp } from './helpers.ts';
import { seed } from '../src/seed.ts';
import * as notebooksRepo from '../src/repo/notebooks.ts';
import * as sectionsRepo from '../src/repo/sections.ts';
import * as pagesRepo from '../src/repo/pages.ts';

describe('about routes', () => {
  it('GET /api/about returns version, dataDir, dbSize and counts', async () => {
    const { app, db, clock, close, dataDir } = makeApp();
    await seed(db, clock);

    const response = await app.inject({
      method: 'GET',
      url: '/api/about',
    });

    expect(response.statusCode).toBe(200);
    const about = response.json();

    expect(about.version).toBe('0.1.0-test');
    expect(about.dataDir).toContain(dataDir);
    expect(about.dbSizeBytes).toBeGreaterThan(0);
    expect(about.counts).toBeDefined();
    expect(about.counts.notebooks).toBeGreaterThanOrEqual(1); // seeded
    expect(about.counts.pages).toBeGreaterThanOrEqual(1); // seeded

    await close();
  });

  it('counts reflect actual data', async () => {
    const { app, db, clock, close } = makeApp();
    await seed(db, clock);

    // Create additional items
    const nb = notebooksRepo.create(db, { name: 'Test', color: 'blue' }, new Date().toISOString());
    const sec = sectionsRepo.create(
      db,
      { notebookId: nb.id, name: 'Section', color: 'blue' },
      new Date().toISOString()
    );
    pagesRepo.create(db, { sectionId: sec.id, title: 'Page' }, new Date().toISOString());

    const response = await app.inject({
      method: 'GET',
      url: '/api/about',
    });

    const about = response.json();
    expect(about.counts.notebooks).toBe(2); // seeded + created
    expect(about.counts.pages).toBe(2); // seeded + created

    await close();
  });
});
