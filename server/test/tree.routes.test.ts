import { describe, it, expect } from 'vitest';
import { generateKeyBetween } from 'fractional-indexing';
import { makeApp, at } from './helpers.ts';
import type { Notebook, Section, Page, ServerEvent } from '@daedalus/shared';
import { seed } from '../src/seed.ts';

describe('tree routes', () => {
  describe('notebooks', () => {
    it('POST /api/notebooks creates a notebook at the end', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const response = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });

      expect(response.statusCode).toBe(200);
      const notebook = response.json<Notebook>();
      expect(notebook.name).toBe('Work');
      expect(notebook.color).toBe('blue');
      expect(notebook.version).toBe(0);
      expect(notebook.deletedAt).toBeNull();

      await close();
    });

    it('POST /api/notebooks validates color against FLUENT_COLOR_KEYS', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const response = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'invalid_color' },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error).toBe('invalid');

      await close();
    });

    it('POST /api/notebooks rejects position in body', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const response = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue', position: 'a0' },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error).toBe('invalid');

      await close();
    });

    it('POST /api/notebooks emits upsert event', async () => {
      const { app, db, bus, clock, close } = makeApp();
      await seed(db, clock);

      const events: ServerEvent[] = [];
      bus.subscribe((event) => events.push(event));

      await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });

      const upsertEvent = events.find((e) => e.type === 'upsert' && e.entity === 'notebook');
      expect(upsertEvent).toBeDefined();
      if (upsertEvent?.type === 'upsert') {
        expect((upsertEvent.data as Notebook).name).toBe('Work');
      }

      await close();
    });

    it('PATCH /api/notebooks/:id updates a notebook', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const createRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = createRes.json<Notebook>();

      const response = await app.inject({
        method: 'PATCH',
        url: `/api/notebooks/${notebook.id}`,
        payload: { name: 'Personal', version: notebook.version },
      });

      expect(response.statusCode).toBe(200);
      const updated = response.json<Notebook>();
      expect(updated.name).toBe('Personal');
      expect(updated.color).toBe('blue'); // unchanged
      expect(updated.version).toBe(1);

      await close();
    });

    it('PATCH /api/notebooks/:id validates color', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const createRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = createRes.json<Notebook>();

      const response = await app.inject({
        method: 'PATCH',
        url: `/api/notebooks/${notebook.id}`,
        payload: { color: 'bad_color', version: notebook.version },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error).toBe('invalid');

      await close();
    });

    it('PATCH /api/notebooks/:id returns 409 on stale version', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const createRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = createRes.json<Notebook>();

      // Update once
      await app.inject({
        method: 'PATCH',
        url: `/api/notebooks/${notebook.id}`,
        payload: { name: 'Work Updated', version: notebook.version },
      });

      // Try to patch with stale version
      const response = await app.inject({
        method: 'PATCH',
        url: `/api/notebooks/${notebook.id}`,
        payload: { name: 'Stale Update', version: notebook.version },
      });

      expect(response.statusCode).toBe(409);
      const error = response.json();
      expect(error.error).toBe('stale');
      expect(error.current).toBeDefined();
      expect(error.current.name).toBe('Work Updated');
      expect(error.current.version).toBe(1);

      await close();
    });

    it('PATCH /api/notebooks/:id returns 404 for unknown notebook', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const response = await app.inject({
        method: 'PATCH',
        url: '/api/notebooks/01JFFFFFFFFFFFFFFFFFFFFFFF',
        payload: { name: 'Test', version: 0 },
      });

      expect(response.statusCode).toBe(404);
      expect(response.json().error).toBe('not_found');

      await close();
    });

    it('DELETE /api/notebooks/:id moves notebook to trash', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const createRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = createRes.json<Notebook>();

      const response = await app.inject({
        method: 'DELETE',
      headers: { 'content-type': 'application/json' },
        url: `/api/notebooks/${notebook.id}`,
      });

      expect(response.statusCode).toBe(200);
      const result = response.json();
      expect(result.ok).toBe(true);

      // Verify it's in trash
      const trashRes = await app.inject({
        method: 'GET',
        url: '/api/trash',
      });
      const trash = trashRes.json();
      expect(trash.some((e: any) => e.id === notebook.id && e.kind === 'notebook')).toBe(true);

      await close();
    });
  });

  describe('sections', () => {
    it('POST /api/sections creates a section', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const nbRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = nbRes.json<Notebook>();

      const response = await app.inject({
        method: 'POST',
        url: '/api/sections',
        payload: { notebookId: notebook.id, name: 'Infra', color: 'teal' },
      });

      expect(response.statusCode).toBe(200);
      const section = response.json<Section>();
      expect(section.name).toBe('Infra');
      expect(section.color).toBe('teal');
      expect(section.notebookId).toBe(notebook.id);

      await close();
    });

    it('POST /api/sections validates color', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const nbRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = nbRes.json<Notebook>();

      const response = await app.inject({
        method: 'POST',
        url: '/api/sections',
        payload: { notebookId: notebook.id, name: 'Infra', color: 'bad' },
      });

      expect(response.statusCode).toBe(400);

      await close();
    });

    it('POST /api/sections rejects position in body', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const nbRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = nbRes.json<Notebook>();

      const response = await app.inject({
        method: 'POST',
        url: '/api/sections',
        payload: { notebookId: notebook.id, name: 'Infra', color: 'teal', position: 'a0' },
      });

      expect(response.statusCode).toBe(400);

      await close();
    });

    it('PATCH /api/sections/:id updates a section', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const nbRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = nbRes.json<Notebook>();

      const createRes = await app.inject({
        method: 'POST',
        url: '/api/sections',
        payload: { notebookId: notebook.id, name: 'Infra', color: 'teal' },
      });
      const section = createRes.json<Section>();

      const response = await app.inject({
        method: 'PATCH',
        url: `/api/sections/${section.id}`,
        payload: { name: 'Platform', version: section.version },
      });

      expect(response.statusCode).toBe(200);
      const updated = response.json<Section>();
      expect(updated.name).toBe('Platform');
      expect(updated.version).toBe(1);

      await close();
    });

    it('PATCH /api/sections/:id returns 409 on stale version', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const nbRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = nbRes.json<Notebook>();

      const createRes = await app.inject({
        method: 'POST',
        url: '/api/sections',
        payload: { notebookId: notebook.id, name: 'Infra', color: 'teal' },
      });
      const section = createRes.json<Section>();

      // Update once
      await app.inject({
        method: 'PATCH',
        url: `/api/sections/${section.id}`,
        payload: { name: 'Updated', version: section.version },
      });

      // Try stale version
      const response = await app.inject({
        method: 'PATCH',
        url: `/api/sections/${section.id}`,
        payload: { name: 'Stale', version: section.version },
      });

      expect(response.statusCode).toBe(409);
      expect(response.json().error).toBe('stale');

      await close();
    });

    it('DELETE /api/sections/:id moves section to trash', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const nbRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = nbRes.json<Notebook>();

      const createRes = await app.inject({
        method: 'POST',
        url: '/api/sections',
        payload: { notebookId: notebook.id, name: 'Infra', color: 'teal' },
      });
      const section = createRes.json<Section>();

      const response = await app.inject({
        method: 'DELETE',
      headers: { 'content-type': 'application/json' },
        url: `/api/sections/${section.id}`,
      });

      expect(response.statusCode).toBe(200);

      await close();
    });
  });

  describe('pages', () => {
    it('POST /api/pages creates a page', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const nbRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = nbRes.json<Notebook>();

      const secRes = await app.inject({
        method: 'POST',
        url: '/api/sections',
        payload: { notebookId: notebook.id, name: 'Infra', color: 'teal' },
      });
      const section = secRes.json<Section>();

      const response = await app.inject({
        method: 'POST',
        url: '/api/pages',
        payload: { sectionId: section.id, title: 'Setup Notes' },
      });

      expect(response.statusCode).toBe(200);
      const page = response.json<Page>();
      expect(page.title).toBe('Setup Notes');
      expect(page.sectionId).toBe(section.id);
      expect(page.parentPageId).toBeNull();

      await close();
    });

    it('POST /api/pages rejects position in body', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const nbRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = nbRes.json<Notebook>();

      const secRes = await app.inject({
        method: 'POST',
        url: '/api/sections',
        payload: { notebookId: notebook.id, name: 'Infra', color: 'teal' },
      });
      const section = secRes.json<Section>();

      const response = await app.inject({
        method: 'POST',
        url: '/api/pages',
        payload: { sectionId: section.id, title: 'Setup', position: 'a0' },
      });

      expect(response.statusCode).toBe(400);

      await close();
    });

    it('PATCH /api/pages/:id updates a page', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const nbRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = nbRes.json<Notebook>();

      const secRes = await app.inject({
        method: 'POST',
        url: '/api/sections',
        payload: { notebookId: notebook.id, name: 'Infra', color: 'teal' },
      });
      const section = secRes.json<Section>();

      const createRes = await app.inject({
        method: 'POST',
        url: '/api/pages',
        payload: { sectionId: section.id, title: 'Old Title' },
      });
      const page = createRes.json<Page>();

      const response = await app.inject({
        method: 'PATCH',
        url: `/api/pages/${page.id}`,
        payload: { title: 'New Title', version: page.version },
      });

      expect(response.statusCode).toBe(200);
      const updated = response.json<Page>();
      expect(updated.title).toBe('New Title');
      expect(updated.version).toBe(1);

      await close();
    });

    it('PATCH /api/pages/:id sets the page date (an ISO instant), and refuses one that is not', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const notebook = (await app.inject({ method: 'POST', url: '/api/notebooks', payload: { name: 'Work', color: 'blue' } })).json<Notebook>();
      const section = (
        await app.inject({ method: 'POST', url: '/api/sections', payload: { notebookId: notebook.id, name: 'Infra', color: 'teal' } })
      ).json<Section>();
      const page = (await app.inject({ method: 'POST', url: '/api/pages', payload: { sectionId: section.id, title: 'Dated' } })).json<Page>();

      const response = await app.inject({
        method: 'PATCH',
        url: `/api/pages/${page.id}`,
        payload: { pageDate: '2025-04-25T16:59:00.000Z', version: page.version },
      });
      expect(response.statusCode).toBe(200);
      const updated = response.json<Page>();
      expect(updated.pageDate).toBe('2025-04-25T16:59:00.000Z');
      expect(updated.title).toBe('Dated');
      expect(updated.version).toBe(1);

      for (const pageDate of ['yesterday', '2025-04-25', 12]) {
        const bad = await app.inject({ method: 'PATCH', url: `/api/pages/${page.id}`, payload: { pageDate, version: updated.version } });
        expect(bad.statusCode).toBe(400);
      }

      await close();
    });

    it('PATCH /api/pages/:id returns 409 on stale version', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const nbRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = nbRes.json<Notebook>();

      const secRes = await app.inject({
        method: 'POST',
        url: '/api/sections',
        payload: { notebookId: notebook.id, name: 'Infra', color: 'teal' },
      });
      const section = secRes.json<Section>();

      const createRes = await app.inject({
        method: 'POST',
        url: '/api/pages',
        payload: { sectionId: section.id, title: 'Test' },
      });
      const page = createRes.json<Page>();

      // Update once
      await app.inject({
        method: 'PATCH',
        url: `/api/pages/${page.id}`,
        payload: { title: 'Updated', version: page.version },
      });

      // Try stale
      const response = await app.inject({
        method: 'PATCH',
        url: `/api/pages/${page.id}`,
        payload: { title: 'Stale', version: page.version },
      });

      expect(response.statusCode).toBe(409);
      expect(response.json().error).toBe('stale');

      await close();
    });

    it('POST /api/pages/:id/move moves a page', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const nbRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = nbRes.json<Notebook>();

      const secRes = await app.inject({
        method: 'POST',
        url: '/api/sections',
        payload: { notebookId: notebook.id, name: 'Infra', color: 'teal' },
      });
      const section = secRes.json<Section>();

      const page1Res = await app.inject({
        method: 'POST',
        url: '/api/pages',
        payload: { sectionId: section.id, title: 'First' },
      });
      const page1 = page1Res.json<Page>();

      const page2Res = await app.inject({
        method: 'POST',
        url: '/api/pages',
        payload: { sectionId: section.id, title: 'Second' },
      });
      const page2 = page2Res.json<Page>();

      // Move page2 to first position
      const response = await app.inject({
        method: 'POST',
        url: `/api/pages/${page2.id}/move`,
        payload: { sectionId: section.id, parentPageId: null, after: null },
      });

      expect(response.statusCode).toBe(200);
      const moved = response.json<Page[]>();
      expect(moved.length).toBeGreaterThan(0);
      expect(moved[0].id).toBe(page2.id);

      await close();
    });

    it('POST /api/pages/:id/move returns 400 on depth > 2', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const nbRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = nbRes.json<Notebook>();

      const secRes = await app.inject({
        method: 'POST',
        url: '/api/sections',
        payload: { notebookId: notebook.id, name: 'Infra', color: 'teal' },
      });
      const section = secRes.json<Section>();

      const page1Res = await app.inject({
        method: 'POST',
        url: '/api/pages',
        payload: { sectionId: section.id, title: 'Top' },
      });
      const page1 = page1Res.json<Page>();

      const page2Res = await app.inject({
        method: 'POST',
        url: '/api/pages',
        payload: { sectionId: section.id, title: 'Sub', parentPageId: page1.id },
      });
      const page2 = page2Res.json<Page>();

      const page3Res = await app.inject({
        method: 'POST',
        url: '/api/pages',
        payload: { sectionId: section.id, title: 'SubSub', parentPageId: page2.id },
      });
      const page3 = page3Res.json<Page>();

      // Try to create another level (would be depth 3)
      const response = await app.inject({
        method: 'POST',
        url: '/api/pages',
        payload: { sectionId: section.id, title: 'Too Deep', parentPageId: page3.id },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error).toBe('too_deep');

      await close();
    });

    it('POST /api/pages/:id/move carries subpages to another section', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const nbRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = nbRes.json<Notebook>();

      const sec1Res = await app.inject({
        method: 'POST',
        url: '/api/sections',
        payload: { notebookId: notebook.id, name: 'Infra', color: 'teal' },
      });
      const section1 = sec1Res.json<Section>();

      const sec2Res = await app.inject({
        method: 'POST',
        url: '/api/sections',
        payload: { notebookId: notebook.id, name: 'Apps', color: 'blue' },
      });
      const section2 = sec2Res.json<Section>();

      const page1Res = await app.inject({
        method: 'POST',
        url: '/api/pages',
        payload: { sectionId: section1.id, title: 'Parent' },
      });
      const page1 = page1Res.json<Page>();

      const page2Res = await app.inject({
        method: 'POST',
        url: '/api/pages',
        payload: { sectionId: section1.id, title: 'Child', parentPageId: page1.id },
      });
      const page2 = page2Res.json<Page>();

      // Move parent to section2
      const response = await app.inject({
        method: 'POST',
        url: `/api/pages/${page1.id}/move`,
        payload: { sectionId: section2.id, parentPageId: null, after: null },
      });

      expect(response.statusCode).toBe(200);
      const moved = response.json<Page[]>();
      expect(moved.length).toBe(2); // parent and child
      expect(moved.some((p) => p.id === page1.id && p.sectionId === section2.id)).toBe(true);
      expect(moved.some((p) => p.id === page2.id && p.sectionId === section2.id)).toBe(true);

      await close();
    });

    it('GET /api/pages/:id/content returns page with boxes and diagrams', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const nbRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = nbRes.json<Notebook>();

      const secRes = await app.inject({
        method: 'POST',
        url: '/api/sections',
        payload: { notebookId: notebook.id, name: 'Infra', color: 'teal' },
      });
      const section = secRes.json<Section>();

      const pageRes = await app.inject({
        method: 'POST',
        url: '/api/pages',
        payload: { sectionId: section.id, title: 'Test Page' },
      });
      const page = pageRes.json<Page>();

      const response = await app.inject({
        method: 'GET',
        url: `/api/pages/${page.id}/content`,
      });

      expect(response.statusCode).toBe(200);
      const content = response.json();
      expect(content.page).toBeDefined();
      expect(content.page.id).toBe(page.id);
      expect(content.boxes).toEqual([]);
      expect(content.diagrams).toEqual([]);

      await close();
    });

    it('DELETE /api/pages/:id moves page to trash', async () => {
      const { app, db, clock, close } = makeApp();
      await seed(db, clock);

      const nbRes = await app.inject({
        method: 'POST',
        url: '/api/notebooks',
        payload: { name: 'Work', color: 'blue' },
      });
      const notebook = nbRes.json<Notebook>();

      const secRes = await app.inject({
        method: 'POST',
        url: '/api/sections',
        payload: { notebookId: notebook.id, name: 'Infra', color: 'teal' },
      });
      const section = secRes.json<Section>();

      const pageRes = await app.inject({
        method: 'POST',
        url: '/api/pages',
        payload: { sectionId: section.id, title: 'Test' },
      });
      const page = pageRes.json<Page>();

      const response = await app.inject({
        method: 'DELETE',
      headers: { 'content-type': 'application/json' },
        url: `/api/pages/${page.id}`,
      });

      expect(response.statusCode).toBe(200);

      await close();
    });
  });
  describe('reorder', () => {
    async function post<T>(app: ReturnType<typeof makeApp>['app'], url: string, payload: Record<string, unknown>): Promise<T> {
      const response = await app.inject({ method: 'POST', url, payload });
      expect(response.statusCode).toBe(200);
      return response.json<T>();
    }

    async function order(app: ReturnType<typeof makeApp>['app'], notebookId?: string) {
      const boot = (await app.inject({ method: 'GET', url: '/api/bootstrap' })).json<{ notebooks: Notebook[]; sections: Section[] }>();
      return notebookId ? boot.sections.filter((s) => s.notebookId === notebookId).map((s) => s.name) : boot.notebooks.map((n) => n.name);
    }

    it('POST /api/notebooks/:id/move reorders to first and after a sibling, and emits an upsert', async () => {
      const { app, bus, close } = makeApp();
      const a = await post<Notebook>(app, '/api/notebooks', { name: 'A', color: 'blue' });
      const b = await post<Notebook>(app, '/api/notebooks', { name: 'B', color: 'red' });
      const c = await post<Notebook>(app, '/api/notebooks', { name: 'C', color: 'teal' });
      const events: ServerEvent[] = [];
      bus.subscribe((event) => events.push(event));

      const first = await post<Notebook>(app, `/api/notebooks/${c.id}/move`, { after: null });
      expect(first).toMatchObject({ id: c.id, version: c.version + 1 });
      expect(await order(app)).toEqual(['C', 'A', 'B']);
      expect(events).toEqual([{ type: 'upsert', entity: 'notebook', data: first }]);

      await post<Notebook>(app, `/api/notebooks/${c.id}/move`, { after: a.id });
      expect(await order(app)).toEqual(['A', 'C', 'B']);
      await post<Notebook>(app, `/api/notebooks/${a.id}/move`, { after: b.id });
      expect(await order(app)).toEqual(['C', 'B', 'A']);

      await close();
    });

    it('POST /api/notebooks/:id/move: an after that is not a live sibling, or another key, is 400; an unknown or trashed notebook 404', async () => {
      const { app, close } = makeApp();
      const a = await post<Notebook>(app, '/api/notebooks', { name: 'A', color: 'blue' });
      const gone = await post<Notebook>(app, '/api/notebooks', { name: 'Gone', color: 'red' });
      await app.inject({ method: 'DELETE', url: `/api/notebooks/${gone.id}`, headers: { 'content-type': 'application/json' } });
      const move = (id: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url: `/api/notebooks/${id}/move`, payload });

      for (const payload of [{ after: gone.id }, { after: a.id }, { after: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }]) {
        const response = await move(a.id, payload);
        expect(response.statusCode).toBe(400);
        expect(response.json().error).toBe('invalid');
      }
      expect((await move(a.id, { after: null, position: 'a0' })).statusCode).toBe(400);
      expect((await move(a.id, {})).statusCode).toBe(400);
      expect((await move(gone.id, { after: null })).statusCode).toBe(404);
      expect((await move('01ARZ3NDEKTSV4RRFFQ69G5FAV', { after: null })).statusCode).toBe(404);
      expect(await order(app)).toEqual(['A']);

      await close();
    });

    it('POST /api/sections/:id/move reorders within its notebook, and emits an upsert', async () => {
      const { app, bus, close } = makeApp();
      const nb = await post<Notebook>(app, '/api/notebooks', { name: 'Work', color: 'blue' });
      const s1 = await post<Section>(app, '/api/sections', { notebookId: nb.id, name: 'S1', color: 'teal' });
      const s2 = await post<Section>(app, '/api/sections', { notebookId: nb.id, name: 'S2', color: 'teal' });
      const s3 = await post<Section>(app, '/api/sections', { notebookId: nb.id, name: 'S3', color: 'teal' });
      const events: ServerEvent[] = [];
      bus.subscribe((event) => events.push(event));

      const first = await post<Section>(app, `/api/sections/${s3.id}/move`, { after: null });
      expect(first).toMatchObject({ id: s3.id, notebookId: nb.id, version: s3.version + 1 });
      expect(await order(app, nb.id)).toEqual(['S3', 'S1', 'S2']);
      expect(events).toEqual([{ type: 'upsert', entity: 'section', data: first }]);

      await post<Section>(app, `/api/sections/${s3.id}/move`, { after: s1.id });
      expect(await order(app, nb.id)).toEqual(['S1', 'S3', 'S2']);
      await post<Section>(app, `/api/sections/${s1.id}/move`, { after: s2.id });
      expect(await order(app, nb.id)).toEqual(['S3', 'S2', 'S1']);

      await close();
    });

    it('POST /api/sections/:id/move: a section of another notebook as after, or a notebookId, is 400; an unknown or trashed section 404', async () => {
      const { app, close } = makeApp();
      const nb = await post<Notebook>(app, '/api/notebooks', { name: 'Work', color: 'blue' });
      const other = await post<Notebook>(app, '/api/notebooks', { name: 'Home', color: 'red' });
      const s1 = await post<Section>(app, '/api/sections', { notebookId: nb.id, name: 'S1', color: 'teal' });
      const gone = await post<Section>(app, '/api/sections', { notebookId: nb.id, name: 'Gone', color: 'teal' });
      const away = await post<Section>(app, '/api/sections', { notebookId: other.id, name: 'Away', color: 'teal' });
      await app.inject({ method: 'DELETE', url: `/api/sections/${gone.id}`, headers: { 'content-type': 'application/json' } });
      const move = (id: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url: `/api/sections/${id}/move`, payload });

      for (const payload of [{ after: away.id }, { after: gone.id }, { after: s1.id }]) {
        const response = await move(s1.id, payload);
        expect(response.statusCode).toBe(400);
        expect(response.json().error).toBe('invalid');
      }
      expect((await move(s1.id, { after: null, notebookId: other.id })).statusCode).toBe(400);
      expect((await move(gone.id, { after: null })).statusCode).toBe(404);
      expect((await move('01ARZ3NDEKTSV4RRFFQ69G5FAV', { after: null })).statusCode).toBe(404);
      expect(await order(app, nb.id)).toEqual(['S1']);
      expect(await order(app, other.id)).toEqual(['Away']);

      await close();
    });
  });
});
