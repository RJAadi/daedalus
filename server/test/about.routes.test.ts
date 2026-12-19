import { describe, it, expect } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as trashRepo from '../src/repo/trash.ts';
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

  it('says the draw.io version, the size of the assets folder, and counts sections, boxes, diagrams and images', async () => {
    const { app, db, clock, close, dataDir } = makeApp();
    await seed(db, clock);
    const before = (await app.inject({ method: 'GET', url: '/api/about' })).json();
    expect(before.drawioVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(before.counts).toMatchObject({ sections: 1, images: 0 });
    expect(before.counts.boxes).toBeGreaterThanOrEqual(1);
    expect(before.counts.diagrams).toBeGreaterThanOrEqual(1); // the welcome page's diagram
    expect(before.assetsSizeBytes).toBe(0);

    // Two files in the assets folder, and a trashed section that isn't counted
    mkdirSync(join(dataDir, 'assets'), { recursive: true });
    writeFileSync(join(dataDir, 'assets', 'a'.repeat(64)), Buffer.alloc(1000));
    writeFileSync(join(dataDir, 'assets', 'b'.repeat(64)), Buffer.alloc(24));
    const nb = notebooksRepo.list(db)[0];
    const gone = sectionsRepo.create(db, { notebookId: nb.id, name: 'Gone', color: 'red' }, new Date().toISOString());
    trashRepo.softDelete(db, 'section', gone.id, new Date().toISOString());

    const after = (await app.inject({ method: 'GET', url: '/api/about' })).json();
    expect(after.assetsSizeBytes).toBe(1024);
    expect(after.counts.sections).toBe(1);

    await close();
  });
});
