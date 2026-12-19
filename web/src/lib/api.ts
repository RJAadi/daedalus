/**
 * The API client: one typed method per server route.
 *
 * Every JSON mutation sends `Content-Type: application/json` and a JSON body,
 * `{}` when the route takes none; the server refuses anything else. The two
 * raw-body uploads (`POST /api/assets`, `POST /api/restore`) send their own
 * content type and the upload header (`X-Daedalus-Upload: 1`) instead.
 *
 * A refused call rejects with `ApiError { status, body }`: the body is the
 * server's JSON, so a stale write's `409 { error: 'stale', current }` carries
 * the row as the server has it now.
 *
 * A 401 `unauthorized` is the session check refusing: the session ended (sign
 * out everywhere, a passcode change, a restore, expiry). Every call that gets
 * one tells the signed-out handler (`onSignedOut`), which takes the app to
 * Login, and still rejects. Other 401 codes (a wrong passcode) are answers.
 */

import {
  UPLOAD_HEADER,
  type Asset,
  type BackupEntry,
  type Bootstrap,
  type Box,
  type DiagramFull,
  type DiagramMeta,
  type DocJSON,
  type FluentColorKey,
  type Id,
  type Notebook,
  type Page,
  type PageContent,
  type SearchHit,
  type Section,
  type Settings,
  type TrashEntry,
  type TrashKind,
} from '@daedalus/shared';

/** The error body the server sends: a stable code, and per code more (`current`, `issues`, `retryAfterMs`). */
export interface ErrorBody {
  error: string;
  message?: string;
  /** With 409 `stale`: the row as the server has it now. */
  current?: unknown;
  /** With 400 `invalid`: what was wrong, and where. */
  issues?: { path?: (string | number)[]; message: string }[];
  /** With 429 `rate_limited`: how long until a try is checked again. */
  retryAfterMs?: number;
  [key: string]: unknown;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: ErrorBody
  ) {
    super(`API error ${status}: ${body.error}`);
    this.name = 'ApiError';
  }

  /** The stable code in the body, such as `stale`, `too_large` or `invalid_passcode`. */
  get code(): string {
    return this.body.error;
  }
}

/** The session check's code: the session is over and the app has to sign in again. */
export const UNAUTHORIZED = 'unauthorized';

let signedOutHandler: (() => void) | null = null;

/** Who hears of a 401 `unauthorized` (the app, which shows Login); null to stop. */
export function onSignedOut(handler: (() => void) | null): void {
  signedOutHandler = handler;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    const parsed: unknown = await response.json().catch(() => null);
    const body: ErrorBody =
      parsed && typeof parsed === 'object' && typeof (parsed as ErrorBody).error === 'string'
        ? (parsed as ErrorBody)
        : { error: 'unknown' };
    if (response.status === 401 && body.error === UNAUTHORIZED) signedOutHandler?.();
    throw new ApiError(response.status, body);
  }
  return response.json() as Promise<T>;
}

const get = <T>(url: string): Promise<T> => request<T>(url);

function send<T>(method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body: unknown = {}, init: Pick<RequestInit, 'keepalive'> = {}): Promise<T> {
  return request<T>(url, {
    ...init,
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** A raw-body upload: its own content type, and the header that shows it came from the app. */
function upload<T>(url: string, body: Blob, contentType: string, headers: Record<string, string> = {}): Promise<T> {
  return request<T>(url, {
    method: 'POST',
    headers: { 'Content-Type': contentType, [UPLOAD_HEADER]: '1', ...headers },
    body,
  });
}

const enc = encodeURIComponent;

type Ok = { ok: boolean };

/** What Settings → About shows. */
export interface About {
  version: string;
  drawioVersion: string;
  dataDir: string;
  dbSizeBytes: number;
  /** The files in the assets folder (images). */
  assetsSizeBytes: number;
  /** Live items only: what is in Trash isn't counted. */
  counts: { notebooks: number; sections: number; pages: number; boxes: number; diagrams: number; images: number };
}

/** A settings change: any part of any group. */
export type SettingsPatch = { [G in keyof Settings]?: Partial<Settings[G]> };

export interface BoxCreate {
  /** The client's own ULID: a retry with the same id returns the box made the first time. */
  id: Id;
  pageId: Id;
  x: number;
  y: number;
  width: number | null;
  z: number;
  doc: DocJSON;
  conflictOf?: Id | null;
}

export interface BoxGeometry {
  x: number;
  y: number;
  width: number | null;
  z: number;
  geomVersion: number;
}

export const api = {
  health: (): Promise<{ ok: boolean; version: string }> => get('/api/health'),
  bootstrap: (): Promise<Bootstrap> => get('/api/bootstrap'),
  about: (): Promise<About> => get('/api/about'),
  /** The event stream's address (sse.ts opens it). */
  eventsUrl: '/api/events',

  notebooks: {
    create: (body: { name: string; color: FluentColorKey }): Promise<Notebook> => send('POST', '/api/notebooks', body),
    patch: (id: Id, body: { version: number; name?: string; color?: FluentColorKey }): Promise<Notebook> =>
      send('PATCH', `/api/notebooks/${enc(id)}`, body),
    /** To Trash, with its sections and pages. */
    remove: (id: Id): Promise<Ok> => send('DELETE', `/api/notebooks/${enc(id)}`),
    /** Right after the notebook `after` (null: first). */
    move: (id: Id, body: { after: Id | null }): Promise<Notebook> => send('POST', `/api/notebooks/${enc(id)}/move`, body),
  },

  sections: {
    create: (body: { notebookId: Id; name: string; color: FluentColorKey }): Promise<Section> => send('POST', '/api/sections', body),
    patch: (id: Id, body: { version: number; name?: string; color?: FluentColorKey }): Promise<Section> =>
      send('PATCH', `/api/sections/${enc(id)}`, body),
    remove: (id: Id): Promise<Ok> => send('DELETE', `/api/sections/${enc(id)}`),
    /** Right after the section `after` of the same notebook (null: first). */
    move: (id: Id, body: { after: Id | null }): Promise<Section> => send('POST', `/api/sections/${enc(id)}/move`, body),
  },

  pages: {
    /** 400 `too_deep` below two levels of subpages. */
    create: (body: { sectionId: Id; title: string; parentPageId?: Id | null }): Promise<Page> => send('POST', '/api/pages', body),
    /** A new title, or a new date and time under it (`pageDate`, an ISO instant). */
    patch: (id: Id, body: { version: number; title?: string; pageDate?: string }): Promise<Page> =>
      send('PATCH', `/api/pages/${enc(id)}`, body),
    remove: (id: Id): Promise<Ok> => send('DELETE', `/api/pages/${enc(id)}`),
    /** After `after` (null: first) under `parentPageId` in `sectionId`; the pages whose place changed come back. */
    move: (id: Id, body: { sectionId: Id; parentPageId: Id | null; after: Id | null }): Promise<Page[]> =>
      send('POST', `/api/pages/${enc(id)}/move`, body),
    /** Its boxes and diagrams; a page in Trash too. */
    content: (id: Id): Promise<PageContent> => get(`/api/pages/${enc(id)}/content`),
  },

  boxes: {
    create: (body: BoxCreate): Promise<Box> => send('POST', '/api/boxes', body),
    /** 409 `stale` with the current box when `geomVersion` is behind. */
    geometry: (id: Id, body: BoxGeometry): Promise<Box> => send('PATCH', `/api/boxes/${enc(id)}/geometry`, body),
    /** 409 `stale` when `docVersion` is behind; 413 `too_large` over 5 MB. */
    doc: (id: Id, body: { doc: DocJSON; docVersion: number }): Promise<Box> => send('PUT', `/api/boxes/${enc(id)}/doc`, body),
    /** A conflict copy kept: its mark is cleared. */
    keep: (id: Id): Promise<Box> => send('POST', `/api/boxes/${enc(id)}/keep`),
    remove: (id: Id): Promise<Ok> => send('DELETE', `/api/boxes/${enc(id)}`),
  },

  diagrams: {
    /** The client's own ULID: a retry with the same id gets the diagram made the first time. 413 `too_large` over 10 MB. */
    create: (body: { id: Id; xml: string; svg: string }): Promise<DiagramMeta> => send('POST', '/api/diagrams', body),
    get: (id: Id): Promise<DiagramFull> => get(`/api/diagrams/${enc(id)}`),
    /** 409 `stale` when `version` is behind; 413 `too_large` over 10 MB. */
    save: (id: Id, body: { xml: string; svg: string; version: number }): Promise<DiagramMeta> =>
      send('PUT', `/api/diagrams/${enc(id)}`, body),
    /**
     * The open editor's autosave, with the version that editor works from (400 above the current one); `keepalive`
     * lets it finish as the tab closes (a small one: the browser caps those at 64 KB).
     */
    saveDraft: (id: Id, body: { xml: string; baseVersion: number }, opts: { keepalive?: boolean } = {}): Promise<DiagramMeta> =>
      send('PUT', `/api/diagrams/${enc(id)}/draft`, body, opts),
    dropDraft: (id: Id): Promise<DiagramMeta> => send('DELETE', `/api/diagrams/${enc(id)}/draft`),
    /** The preview's address, for an `<img>`; `v` busts the cache when the diagram changes. */
    previewUrl: (id: Id, v?: string): string => `/api/diagrams/${enc(id)}/preview.svg${v ? `?v=${enc(v)}` : ''}`,
  },

  assets: {
    /** A PNG, JPEG, GIF or WebP, sent as it is (25 MB at most). */
    upload: (file: Blob, filename: string): Promise<Asset> =>
      upload('/api/assets', file, file.type || 'application/octet-stream', { 'X-Filename': enc(filename) }),
    url: (id: Id): string => `/api/assets/${enc(id)}`,
  },

  /** At most 50 hits; an empty query finds nothing. */
  search: (q: string, scope: { notebookId?: Id; sectionId?: Id } = {}): Promise<SearchHit[]> => {
    const query = new URLSearchParams({ q });
    if (scope.notebookId) query.set('notebookId', scope.notebookId);
    if (scope.sectionId) query.set('sectionId', scope.sectionId);
    return get(`/api/search?${query}`);
  },

  trash: {
    list: (): Promise<TrashEntry[]> => get('/api/trash'),
    restore: (kind: TrashKind, id: Id): Promise<Ok> => send('POST', `/api/trash/${kind}/${enc(id)}/restore`),
    /** Delete forever. */
    purge: (kind: TrashKind, id: Id): Promise<Ok> => send('DELETE', `/api/trash/${kind}/${enc(id)}`),
    empty: (): Promise<Ok> => send('POST', '/api/trash/empty'),
  },

  settings: {
    get: (): Promise<Settings> => get('/api/settings'),
    patch: (patch: SettingsPatch): Promise<Settings> => send('PATCH', '/api/settings', patch),
  },

  auth: {
    /** Never refused: whether a passcode is set, and whether this browser is signed in. */
    status: (): Promise<{ required: boolean; authenticated: boolean }> => get('/api/auth/status'),
    /** 401 `invalid_passcode` when wrong; 429 `rate_limited` (with retryAfterMs) after too many. */
    login: (passcode: string): Promise<Ok> => send('POST', '/api/auth/login', { passcode }),
    logout: (): Promise<Ok> => send('POST', '/api/auth/logout'),
  },

  security: {
    /** Set or change the passcode; `current` once one is set (401 `current_required` / `invalid_current`). */
    setPasscode: (body: { current?: string; next: string }): Promise<Ok> => send('PUT', '/api/security/passcode', body),
    removePasscode: (body: { current?: string }): Promise<Ok> => send('DELETE', '/api/security/passcode', body),
    /** Ends every session, this one too. */
    signOutAll: (): Promise<Ok> => send('POST', '/api/security/signout-all'),
  },

  backups: {
    /** Newest first. */
    list: (): Promise<BackupEntry[]> => get('/api/backups'),
    /** Back up now. */
    create: (): Promise<BackupEntry> => send('POST', '/api/backups'),
    /** Where the browser downloads it from. */
    downloadUrl: (name: string): string => `/api/backups/${enc(name)}`,
    remove: (name: string): Promise<Ok> => send('DELETE', `/api/backups/${enc(name)}`),
    /** Replace all data with a backup zip (a safety backup is taken first); the server then sends `reset`. */
    restore: (zip: Blob): Promise<{ ok: boolean; safetyBackup: string }> => upload('/api/restore', zip, 'application/zip'),
  },
};
