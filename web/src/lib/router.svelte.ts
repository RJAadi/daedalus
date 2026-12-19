/**
 * The address bar: `/` and `/n/:notebookId/s/:sectionId/p/:pageId`, with
 * `/n/:notebookId` and `/n/:notebookId/s/:sectionId` for a notebook or a
 * section that has no page open, and `/trash` for the Trash view. Paths, not hashes: the server answers every
 * path outside /api and /drawio with the app. `go()` pushes a new entry (or
 * replaces this one), and Back and Forward are followed.
 */

import type { Id } from '@daedalus/shared';

export type Route =
  | { name: 'home' }
  | { name: 'notebook'; notebookId: Id }
  | { name: 'section'; notebookId: Id; sectionId: Id }
  | { name: 'page'; notebookId: Id; sectionId: Id; pageId: Id }
  | { name: 'trash' };

const HOME: Route = { name: 'home' };

function decode(part: string): string | null {
  try {
    const value = decodeURIComponent(part);
    return value === '' ? null : value;
  } catch {
    return null;
  }
}

/** The route a path names; anything else is home. */
export function parseRoute(path: string): Route {
  const parts = path.split('/').filter((p, i, all) => !(p === '' && (i === 0 || i === all.length - 1)));
  if (parts.length === 0) return HOME;
  if (parts[0] === 'trash') return parts.length === 1 ? { name: 'trash' } : HOME;
  const [n, notebook, s, sectionPart, p, pagePart, ...rest] = parts;
  if (n !== 'n' || rest.length) return HOME;
  const notebookId = decode(notebook ?? '');
  if (!notebookId) return HOME;
  if (parts.length === 2) return { name: 'notebook', notebookId };
  const sectionId = s === 's' ? decode(sectionPart ?? '') : null;
  if (!sectionId) return HOME;
  if (parts.length === 4) return { name: 'section', notebookId, sectionId };
  const pageId = p === 'p' ? decode(pagePart ?? '') : null;
  if (!pageId || parts.length !== 6) return HOME;
  return { name: 'page', notebookId, sectionId, pageId };
}

/** The path for a route. */
export function formatRoute(route: Route): string {
  const e = encodeURIComponent;
  switch (route.name) {
    case 'home':
      return '/';
    case 'notebook':
      return `/n/${e(route.notebookId)}`;
    case 'section':
      return `/n/${e(route.notebookId)}/s/${e(route.sectionId)}`;
    case 'page':
      return `/n/${e(route.notebookId)}/s/${e(route.sectionId)}/p/${e(route.pageId)}`;
    case 'trash':
      return '/trash';
  }
}

export class Router {
  route = $state<Route>(HOME);
  private readonly win: Window;
  private readonly onPop = () => this.read();

  constructor(win: Window = window) {
    this.win = win;
    this.read();
    win.addEventListener('popstate', this.onPop);
  }

  private read(): void {
    this.route = parseRoute(this.win.location.pathname);
  }

  /** Open a route: a new history entry, or this one replaced. The same path again changes nothing. */
  go(route: Route, opts: { replace?: boolean } = {}): void {
    const path = formatRoute(route);
    const { history, location } = this.win;
    if (path === location.pathname && formatRoute(this.route) === path) return;
    if (path !== location.pathname) {
      if (opts.replace) history.replaceState(null, '', path);
      else history.pushState(null, '', path);
    }
    this.route = parseRoute(path);
  }

  /** Stop following Back and Forward. */
  destroy(): void {
    this.win.removeEventListener('popstate', this.onPop);
  }
}

export const router = new Router();
