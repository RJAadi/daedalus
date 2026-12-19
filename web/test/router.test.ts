import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Router, formatRoute, parseRoute } from '../src/lib/router.svelte.ts';

describe('router.test.ts', () => {
  beforeEach(() => history.replaceState(null, '', '/'));
  afterEach(() => history.replaceState(null, '', '/'));

  it('parses and formats /n/a/s/b/p/c', () => {
    const route = { name: 'page', notebookId: 'a', sectionId: 'b', pageId: 'c' } as const;
    expect(parseRoute('/n/a/s/b/p/c')).toEqual(route);
    expect(formatRoute(route)).toBe('/n/a/s/b/p/c');
    expect(parseRoute(formatRoute(route))).toEqual(route);
  });

  it('parses / and anything it does not know as home', () => {
    expect(parseRoute('/')).toEqual({ name: 'home' });
    expect(parseRoute('')).toEqual({ name: 'home' });
    expect(parseRoute('/settings')).toEqual({ name: 'home' });
    expect(parseRoute('/n/a/s/b/p')).toEqual({ name: 'home' });
    expect(formatRoute({ name: 'home' })).toBe('/');
  });

  it('parses and formats /trash, the Trash view', () => {
    expect(parseRoute('/trash')).toEqual({ name: 'trash' });
    expect(parseRoute('/trash/')).toEqual({ name: 'trash' });
    expect(formatRoute({ name: 'trash' })).toBe('/trash');
    expect(parseRoute('/trash/x')).toEqual({ name: 'home' });
  });

  it('parses and formats a notebook or a section with no page open', () => {
    expect(parseRoute('/n/a')).toEqual({ name: 'notebook', notebookId: 'a' });
    expect(parseRoute('/n/a/s/b/')).toEqual({ name: 'section', notebookId: 'a', sectionId: 'b' });
    expect(formatRoute({ name: 'section', notebookId: 'a', sectionId: 'b' })).toBe('/n/a/s/b');
  });

  it('decodes and encodes ids', () => {
    const route = { name: 'page', notebookId: 'a b', sectionId: 'b/c', pageId: 'é' } as const;
    expect(formatRoute(route)).toBe('/n/a%20b/s/b%2Fc/p/%C3%A9');
    expect(parseRoute(formatRoute(route))).toEqual(route);
  });

  it('reads the address at start, go() pushes or replaces, and Back is followed', () => {
    history.replaceState(null, '', '/n/a/s/b/p/c');
    const router = new Router();
    expect(router.route).toEqual({ name: 'page', notebookId: 'a', sectionId: 'b', pageId: 'c' });

    const before = history.length;
    router.go({ name: 'page', notebookId: 'a', sectionId: 'b', pageId: 'd' });
    expect(location.pathname).toBe('/n/a/s/b/p/d');
    expect(history.length).toBe(before + 1);

    router.go({ name: 'section', notebookId: 'a', sectionId: 'x' }, { replace: true });
    expect(location.pathname).toBe('/n/a/s/x');
    expect(history.length).toBe(before + 1);
    expect(router.route).toEqual({ name: 'section', notebookId: 'a', sectionId: 'x' });

    // The same route again leaves the history as it is
    router.go({ name: 'section', notebookId: 'a', sectionId: 'x' });
    expect(history.length).toBe(before + 1);

    history.replaceState(null, '', '/n/q');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(router.route).toEqual({ name: 'notebook', notebookId: 'q' });
    router.destroy();
  });
});
