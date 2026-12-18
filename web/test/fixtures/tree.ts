/** Rows and bootstraps for the web tests: a notebook, its sections and their pages. */

import { DEFAULT_SETTINGS, type Bootstrap, type Notebook, type Page, type Section } from '@daedalus/shared';

const AT = '2026-12-18T09:41:00.000Z';

const base = (id: string) => ({ id, owner: 'local', createdAt: AT, updatedAt: AT, deletedAt: null, version: 1 });

export function notebook(id: string, over: Partial<Notebook> = {}): Notebook {
  return { ...base(id), name: `Notebook ${id}`, color: 'blue', position: 'a0', ...over };
}

export function section(id: string, notebookId: string, over: Partial<Section> = {}): Section {
  return { ...base(id), notebookId, name: `Section ${id}`, color: 'teal', position: 'a0', ...over };
}

export function page(id: string, sectionId: string, over: Partial<Page> = {}): Page {
  return { ...base(id), sectionId, parentPageId: null, title: `Page ${id}`, pageDate: AT, position: 'a0', ...over };
}

export function bootstrap(over: Partial<Bootstrap> = {}): Bootstrap {
  return {
    serverTime: AT,
    version: '0.1.0',
    drawioVersion: '33.0.2',
    notebooks: [],
    sections: [],
    pages: [],
    settings: structuredClone(DEFAULT_SETTINGS),
    auth: { required: false, exposedWithoutPasscode: false },
    ...over,
  };
}
