import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { ulid } from 'ulid';
import { makeApp, at, textDoc, codeDoc, type MakeAppResult } from './helpers.ts';
import type { DatabaseSync } from '../src/db/db.ts';
import * as notebooks from '../src/repo/notebooks.ts';
import * as sections from '../src/repo/sections.ts';
import * as pages from '../src/repo/pages.ts';
import * as boxes from '../src/repo/boxes.ts';
import * as diagrams from '../src/repo/diagrams.ts';
import * as trash from '../src/repo/trash.ts';
import { ftsQuery, rebuild, searchNotes, SEARCH_LIMIT } from '../src/repo/search.ts';
import type { DocJSON, SearchHit } from '@daedalus/shared';

/** Commands as reference pages hold them (Review Focus 1). */
const REFERENCE = [
  'aws eks describe-cluster --name prod --query cluster.identity.oidc.issuer --output text',
  'kubectl get pods -o wide | grep -v NOT_READY',
  'ls a*b (draft) "quoted" \'single\'',
].join('\n');

/** Review Focus 1: each is searched for as text, never parsed as FTS syntax. */
const CODE_QUERIES = ['--output text', 'cluster.identity.oidc.issuer', '"', 'NOT', 'a*b', '('];

const PLAIN_DRAWIO = readFileSync(new URL('./fixtures/plain.drawio', import.meta.url), 'utf8');
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';

let ctx: MakeAppResult;
let db: DatabaseSync;

beforeEach(() => {
  ctx = makeApp();
  db = ctx.db;
});

afterEach(async () => {
  await ctx.close();
});

function notebookWith(name: string) {
  const nb = notebooks.create(db, { name, color: 'blue' }, at(0));
  const s = sections.create(db, { notebookId: nb.id, name: `${name} section`, color: 'teal' }, at(0));
  return { nb, s };
}

function pageIn(sectionId: string, title: string, ...docs: DocJSON[]) {
  const page = pages.create(db, { sectionId, title }, at(0));
  const ids = docs.map(
    (doc) => boxes.create(db, { id: ulid(), pageId: page.id, x: 0, y: 0, width: null, z: 0, doc }, at(0)).id
  );
  return { page, boxIds: ids };
}

async function search(q: string, scope: { notebookId?: string; sectionId?: string } = {}) {
  const params = new URLSearchParams({ q, ...scope });
  return ctx.app.inject({ method: 'GET', url: `/api/search?${params}` });
}

/** The index rows and the rowid map, side by side. */
const indexRows = () => db.prepare('SELECT rowid, page_id, box_id FROM search ORDER BY rowid').all();
const mapRows = () => db.prepare('SELECT rowid, page_id, box_id FROM search_row ORDER BY rowid').all();

describe('search', () => {
  it('› code-like queries never throw and find code', async () => {
    const { s } = notebookWith('Work');
    const { page, boxIds } = pageIn(s.id, 'EKS', codeDoc(REFERENCE));
    const codeHit = { pageId: page.id, boxId: boxIds[0], kind: 'code', title: 'EKS', path: ['Work', 'Work section'] };

    for (const q of CODE_QUERIES) {
      const res = await search(q);
      expect(res.statusCode, q).toBe(200);
      expect(Array.isArray(res.json()), q).toBe(true);
    }
    for (const q of ['--output text', 'cluster.identity.oidc.issuer', 'NOT', 'a*b', '"quoted"', "'single'", 'describe-cluster']) {
      expect((await search(q)).json<SearchHit[]>(), q).toEqual([expect.objectContaining(codeHit)]);
    }
    // Only punctuation: nothing to look for, so nothing found
    expect((await search('"')).json()).toEqual([]);
    expect((await search('(')).json()).toEqual([]);

    // Every printable ASCII character, alone, doubled and around a word, plus NUL and control characters
    const chars = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
    for (const q of [...chars, ...chars.map((c) => c + c), ...chars.map((c) => `${c}aws${c}`), '\u0000', 'aws\u0000eks', '\u0001\u001f', '\\"\\']) {
      const res = await search(q);
      expect(res.statusCode, JSON.stringify(q)).toBe(200);
    }
    expect((await search('aws\u0000describe')).json<SearchHit[]>()).toHaveLength(1);
  });

  it('› scope by notebook and section', async () => {
    const work = notebookWith('Work');
    const home = notebookWith('Home');
    const workOther = sections.create(db, { notebookId: work.nb.id, name: 'Other', color: 'red' }, at(0));
    const a = pageIn(work.s.id, 'Infra', textDoc('terraform plan'));
    const b = pageIn(workOther.id, 'More infra', textDoc('terraform apply'));
    const c = pageIn(home.s.id, 'Garden', textDoc('terraform the garden'));
    const pagesOf = (hits: SearchHit[]) => hits.map((h) => h.pageId).sort();

    expect(pagesOf((await search('terraform')).json())).toEqual([a.page.id, b.page.id, c.page.id].sort());
    expect(pagesOf((await search('terraform', { notebookId: work.nb.id })).json())).toEqual([a.page.id, b.page.id].sort());
    expect(pagesOf((await search('terraform', { sectionId: workOther.id })).json())).toEqual([b.page.id]);
    expect(pagesOf((await search('terraform', { notebookId: home.nb.id, sectionId: work.s.id })).json())).toEqual([]);
    expect((await search('terraform', { notebookId: home.nb.id })).json<SearchHit[]>()[0].path).toEqual([
      'Home',
      'Home section',
    ]);
  });

  it("› trashed pages don't appear", async () => {
    const { nb, s } = notebookWith('Work');
    const { page } = pageIn(s.id, 'Helm', textDoc('helm upgrade --install'));
    const sub = pages.create(db, { sectionId: s.id, title: 'Helm values', parentPageId: page.id }, at(0));
    const found = async () => (await search('helm')).json<SearchHit[]>().map((h) => h.pageId);

    expect((await found()).sort()).toEqual([page.id, page.id, sub.id].sort()); // title, box, subpage title

    trash.softDelete(db, 'page', page.id, at(1));
    expect(await found()).toEqual([]);
    trash.restore(db, 'page', page.id, at(2));
    expect(await found()).toHaveLength(3);

    trash.softDelete(db, 'notebook', nb.id, at(3));
    expect(await found()).toEqual([]);
    // A box written on a trashed page stays out too
    boxes.create(db, { id: ulid(), pageId: page.id, x: 0, y: 0, width: null, z: 0, doc: textDoc('helm rollback') }, at(4));
    expect(await found()).toEqual([]);
  });

  it('› snippet wraps the match in \\u0002…\\u0003', async () => {
    const { s } = notebookWith('Work');
    const { boxIds } = pageIn(s.id, 'Runbook for EKS', codeDoc(REFERENCE));

    const [box] = (await search('oidc')).json<SearchHit[]>();
    expect(box.boxId).toBe(boxIds[0]);
    expect(box.snippet).toContain('cluster.identity.\u0002oidc\u0003.issuer');

    // A title hit's snippet comes from the title
    const [title] = (await search('runbook')).json<SearchHit[]>();
    expect(title).toMatchObject({ boxId: null, title: 'Runbook for EKS', snippet: '\u0002Runbook\u0003 for EKS' });

    // The last token is a prefix, so results follow typing
    expect((await search('desc')).json<SearchHit[]>()[0].snippet).toContain('\u0002describe\u0003-cluster');
  });

  it('› each hit says what matched (the title, text, code or a diagram’s labels), its snippet from that part', async () => {
    const { s } = notebookWith('Work');
    const diagramId = ulid();
    diagrams.create(db, { id: diagramId, xml: PLAIN_DRAWIO, svg: SVG }, at(0));
    const mixed: DocJSON = {
      type: 'doc',
      content: [...textDoc('Look before you leap').content!, ...codeDoc('terraform plan -out tf.plan\nterraform apply tf.plan').content!],
    };
    const diagramDoc: DocJSON = { type: 'doc', content: [{ type: 'diagram', attrs: { diagramId } }] };
    const { page, boxIds } = pageIn(s.id, 'Balancer runbook', textDoc('The balancer drains first'), codeDoc('kubectl drain node-1'), diagramDoc, mixed);
    const [textBox, codeBox, diagramBox, mixedBox] = boxIds;
    const hits = () => {
      const found = (q: string) =>
        Object.fromEntries(searchNotes(db, q).map((h) => [h.boxId ?? 'title', [h.kind, h.snippet]]));
      return {
        balancer: found('balancer'),
        drain: found('drain'),
        terraform: found('terraform'),
        before: found('before'),
      };
    };
    const expected = {
      balancer: {
        title: ['title', '\u0002Balancer\u0003 runbook'],
        [textBox]: ['text', 'The \u0002balancer\u0003 drains first'],
        [diagramBox]: ['diagram', expect.stringContaining('Load \u0002balancer\u0003')],
      },
      drain: {
        [textBox]: ['text', 'The balancer \u0002drains\u0003 first'],
        [codeBox]: ['code', 'kubectl \u0002drain\u0003 node-1'],
      },
      // A box with text and code: the part with the most matches
      terraform: { [mixedBox]: ['code', expect.stringContaining('\u0002terraform\u0003 plan -out')] },
      before: { [mixedBox]: ['text', 'Look \u0002before\u0003 you leap'] },
    };
    expect(hits()).toEqual(expected);

    // Through the route, and the same after the index is rebuilt (a restore)
    expect((await search('kubectl')).json<SearchHit[]>()).toEqual([
      { pageId: page.id, boxId: codeBox, kind: 'code', title: 'Balancer runbook', path: ['Work', 'Work section'], snippet: '\u0002kubectl\u0003 drain node-1' },
    ]);
    rebuild(db);
    expect(hits()).toEqual(expected);
  });

  it('› ftsQuery quotes each token, doubles inner quotes and makes the last a prefix', () => {
    expect(ftsQuery('--output text')).toBe('"--output" "text"*');
    expect(ftsQuery('say "hi"')).toBe('"say" """hi"""*');
    expect(ftsQuery('  a*b\t(  ')).toBe('"a*b" "("*');
    expect(ftsQuery('a\u0000b')).toBe('"a" "b"*');
    expect(ftsQuery('')).toBeNull();
    expect(ftsQuery(' \n\t ')).toBeNull();
  });

  it('› at most 50 hits, best first; a query over 1000 characters is 400, not 500', async () => {
    const { s } = notebookWith('Work');
    const { page } = pageIn(s.id, 'Many', ...Array.from({ length: 60 }, (_, i) => textDoc(`kubectl step ${i}`)));
    pageIn(s.id, 'Best', textDoc('kubectl kubectl kubectl kubectl'));

    const hits = searchNotes(db, 'kubectl');
    expect(hits).toHaveLength(SEARCH_LIMIT);
    expect(hits[0].title).toBe('Best');
    expect(hits.slice(1).every((h) => h.pageId === page.id)).toBe(true);

    expect((await search('x'.repeat(1001))).statusCode).toBe(400);
    expect((await search('x'.repeat(1000))).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/search' })).json()).toEqual([]);
  });

  it('› reindex and delete reach a row by its rowid, not by scanning the UNINDEXED columns', () => {
    const { s } = notebookWith('Work');
    const { page, boxIds } = pageIn(s.id, 'Gateway', textDoc('istio gateway'));
    const [boxId] = boxIds;
    const rowidOf = (box: string | null) =>
      (box === null
        ? db.prepare('SELECT rowid FROM search_row WHERE page_id = ? AND box_id IS NULL').get(page.id)
        : db.prepare('SELECT rowid FROM search_row WHERE box_id = ?').get(box)) as { rowid: number };

    // Change what the index rows say about themselves; only the map still knows them
    db.prepare("UPDATE search SET box_id = 'elsewhere', page_id = 'elsewhere' WHERE rowid = ?").run(rowidOf(boxId).rowid);
    db.prepare("UPDATE search SET page_id = 'elsewhere' WHERE rowid = ?").run(rowidOf(null).rowid);

    boxes.setDoc(db, boxId, textDoc('envoy sidecar'), 1, at(1));
    pages.patch(db, page.id, { title: 'Mesh' }, 0, at(1));
    // The old rows were replaced, not left behind
    expect(db.prepare("SELECT count(*) AS n FROM search WHERE page_id = 'elsewhere'").get()).toEqual({ n: 0 });
    expect(searchNotes(db, 'envoy').map((h) => h.boxId)).toEqual([boxId]);
    expect(searchNotes(db, 'mesh').map((h) => h.boxId)).toEqual([null]);

    db.prepare("UPDATE search SET box_id = 'elsewhere' WHERE rowid = ?").run(rowidOf(boxId).rowid);
    boxes.remove(db, boxId);
    expect(db.prepare("SELECT count(*) AS n FROM search WHERE box_id = 'elsewhere'").get()).toEqual({ n: 0 });
    expect(indexRows()).toEqual(mapRows());
  });

  it('› the rowid map matches the index after writes, purges and rebuild', () => {
    const { s } = notebookWith('Work');
    const a = pageIn(s.id, 'Alpha', textDoc('one'), textDoc('two'));
    const b = pageIn(s.id, 'Beta', textDoc('three'));
    boxes.setDoc(db, a.boxIds[0], textDoc('one again'), 1, at(1));
    pages.patch(db, b.page.id, { title: 'Beta 2' }, 0, at(1));
    boxes.remove(db, a.boxIds[1]);
    expect(indexRows()).toHaveLength(4);
    expect(indexRows()).toEqual(mapRows());

    trash.softDelete(db, 'page', b.page.id, at(2));
    trash.purgeAll(db);
    expect(indexRows()).toHaveLength(2);
    expect(indexRows()).toEqual(mapRows());

    db.exec('DELETE FROM search_row');
    rebuild(db);
    expect(indexRows()).toHaveLength(2);
    expect(indexRows()).toEqual(mapRows());
    expect(searchNotes(db, 'again').map((h) => h.boxId)).toEqual([a.boxIds[0]]);
  });
});
