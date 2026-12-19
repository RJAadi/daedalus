/**
 * The app's side of draw.io's embed protocol (`proto=json`), as a pure state
 * machine: it reads what the editor posts (`onMessage`), posts the answers
 * itself (`post`), and returns what the app has to act on. Time comes from
 * `now()` and is checked on `tick()`, so the tests drive it.
 *
 * - The editor asks for its configuration (`configure`), then for the
 *   diagram (`init`): it gets the XML given to `load` (sent as soon as both
 *   have happened) → `load`. Its own `load` event says the diagram shows →
 *   `ready`. No `init` within 15 s → `failed`, once; later messages change
 *   nothing.
 * - Save (draw.io's Save or Save & Exit) asks the editor for an SVG export
 *   → `export-svg`; the export's answer gives `saved{xml, svg, exit}`, with
 *   the SVG as text and without draw.io's "viewer does not support" link.
 *   A newer save replaces one still exporting. The change stays unsaved
 *   (`modified`) until the app says the write went through (`saved(mark)`);
 *   when it didn't (`saveFailed()`), the editor's status says "Unsaved changes".
 * - The visible editor's changes (`autosave`) come out as `draft{xml}` 2 s
 *   after they pause, and at least every 10 s while they don't; a save
 *   takes the place of a draft still waiting. `flush()` gives the waiting
 *   draft at once (the tab is closing).
 * - Exit gives `exit{modified}`: whether anything is unsaved here (a change
 *   since the last save, or a restored draft). draw.io would ask "All changes
 *   will be lost!" itself; it is told after each change that nothing is
 *   unsaved, so the app asks instead, in its own words, and draw.io doesn't
 *   hold up a reload either. An exit while a save is exporting lets the save
 *   finish and then exits (`saved` with `exit`). An exit while a save is
 *   being written, with nothing changed since, is no question:
 *   `exit{modified: false, writing: true}`, and the host closes once the
 *   write lands (`unsaved` says the same for the host's own ways out).
 *   `close()` stops it all.
 * - `exportAs` asks for an export of what shows (the hidden editor's SVG,
 *   PNG and XML) → `exported{format, data, xml}`.
 */

/** How long the editor has to ask for its diagram. */
export const INIT_TIMEOUT_MS = 15_000;
/** How long after changes pause a draft is written. */
export const DRAFT_DEBOUNCE_MS = 2_000;
/** The longest a change waits for its draft while changes keep coming. */
export const DRAFT_MAX_WAIT_MS = 10_000;

export type ProtocolAction =
  /** The diagram went to the editor. */
  | { type: 'load' }
  /** The editor shows it. */
  | { type: 'ready' }
  /** A save: its SVG is being exported. */
  | { type: 'export-svg' }
  /** A save to write; `mark` goes back to `saved()` once it is written. */
  | { type: 'saved'; xml: string; svg: string; exit: boolean; mark: number }
  | { type: 'draft'; xml: string }
  /** `writing`: nothing is unsaved beyond a save still being written; close once it is. */
  | { type: 'exit'; modified: boolean; writing?: true }
  /** An export asked for with `exportAs`: SVG as text, PNG as a data URI (XML: in `xml`, no data). */
  | { type: 'exported'; format: ExportFormat; data: string; xml: string }
  | { type: 'failed' };

/** SVG and PNG pictures, or the file itself (an SVG export's XML comes deflated; this one reads as it is). */
export type ExportFormat = 'svg' | 'png' | 'xml';

export type ProtocolState = 'starting' | 'waiting' | 'loading' | 'ready' | 'failed' | 'closed';

export interface ProtocolOptions {
  post(msg: Record<string, unknown>): void;
  now(): number;
  /** The visible editor: its changes come back as drafts. */
  autosave?: boolean;
}

export interface Protocol {
  readonly state: ProtocolState;
  /** Something here isn't saved: a change since the last save, or a restored draft. */
  readonly modified: boolean;
  /** Something here isn't saved and isn't in a save being written either. */
  readonly unsaved: boolean;
  /** The diagram to show (`modified`: it isn't what is saved, a restored draft). */
  load(xml: string, opts?: { modified?: boolean }): ProtocolAction[];
  onMessage(data: unknown): ProtocolAction[];
  tick(): ProtocolAction[];
  /** The save with this mark was written. */
  saved(mark: number): void;
  /** A save couldn't be written: the editor's status says the changes aren't saved (they stay modified). */
  saveFailed(): void;
  exportAs(format: ExportFormat, opts?: { scale?: number }): void;
  flush(): ProtocolAction[];
  close(): void;
}

/** What draw.io posts, as far as the app reads it. */
interface EditorMessage {
  event?: unknown;
  xml?: unknown;
  data?: unknown;
  format?: unknown;
  exit?: unknown;
  message?: { ref?: unknown } | null;
}

/** draw.io's fallback for viewers without foreignObject: a link to drawio.com, dead weight in an <img>. */
const FALLBACK_LINK =
  /<switch><g requiredFeatures="http:\/\/www\.w3\.org\/TR\/SVG11\/feature#Extensibility"\/><a [^>]*href="https:\/\/www\.drawio\.com\/doc\/faq\/svg-export-text-problems"[^>]*>[\s\S]*?<\/a><\/switch>/g;

/** An exported SVG as text (draw.io sends a base64 data URI of its UTF-8), without the fallback link. */
export function svgText(data: string): string {
  let svg = data;
  const BASE64 = 'data:image/svg+xml;base64,';
  if (data.startsWith(BASE64)) {
    const bytes = Uint8Array.from(atob(data.slice(BASE64.length)), (c) => c.charCodeAt(0));
    svg = new TextDecoder().decode(bytes);
  } else if (data.startsWith('data:image/svg+xml;utf8,')) {
    svg = data.slice('data:image/svg+xml;utf8,'.length);
  }
  return svg.replace(FALLBACK_LINK, '');
}

function parse(data: unknown): EditorMessage | null {
  if (typeof data !== 'string' || !data.startsWith('{')) return null;
  try {
    const msg: unknown = JSON.parse(data);
    return msg && typeof msg === 'object' ? (msg as EditorMessage) : null;
  } catch {
    return null;
  }
}

export function createProtocol(opts: ProtocolOptions): Protocol {
  const { post, now } = opts;
  const autosave = opts.autosave ?? false;
  const startedAt = now();
  let state: ProtocolState = 'starting';
  let xml: string | null = null;
  let refs = 0;
  /** Changes counted so far, the count the last written save had, and the count the save being written has. */
  let changes = 0;
  let clean = 0;
  let writing = 0;
  let draft: { xml: string; first: number; last: number } | null = null;
  let saving: { xml: string; exit: boolean; mark: number; ref: number } | null = null;
  let exitAfterSave = false;
  const exports = new Map<number, ExportFormat>();

  const open = () => state !== 'failed' && state !== 'closed';

  function sendLoad(): ProtocolAction[] {
    if (state !== 'waiting' || xml === null) return [];
    post({ action: 'load', xml, autosave: autosave ? 1 : 0 });
    state = 'loading';
    return [{ type: 'load' }];
  }

  function exported(msg: EditorMessage): ProtocolAction[] {
    const ref = msg.message?.ref;
    const data = typeof msg.data === 'string' ? msg.data : '';
    if (saving && ref === saving.ref) {
      const done = saving;
      saving = null;
      const exit = done.exit || exitAfterSave;
      exitAfterSave = false;
      writing = Math.max(writing, done.mark);
      return [{ type: 'saved', xml: done.xml, svg: svgText(data), exit, mark: done.mark }];
    }
    const format = typeof ref === 'number' ? exports.get(ref) : undefined;
    if (!format) return [];
    exports.delete(ref as number);
    const out = typeof msg.xml === 'string' ? msg.xml : '';
    return [{ type: 'exported', format, data: format === 'svg' ? svgText(data) : data, xml: out }];
  }

  return {
    get state() {
      return state;
    },
    get modified() {
      return changes > clean;
    },

    get unsaved() {
      return changes > Math.max(clean, writing);
    },

    load(next, loadOpts = {}) {
      xml = next;
      if (loadOpts.modified) changes = clean + 1;
      if (state === 'ready' || state === 'loading') {
        // Another diagram in an editor that is up (the hidden editor's next render)
        state = 'waiting';
      }
      return sendLoad();
    },

    onMessage(data) {
      if (!open()) return [];
      const msg = parse(data);
      if (!msg) return [];
      switch (msg.event) {
        case 'configure':
          // Saves and exports carry the XML as it reads, not deflated (a .drawio download, the search index)
          post({ action: 'configure', config: { compressXml: false } });
          return [];
        case 'init':
          if (state !== 'starting') return [];
          state = 'waiting';
          return sendLoad();
        case 'load':
          if (state !== 'loading') return [];
          state = 'ready';
          return [{ type: 'ready' }];
        case 'autosave': {
          if (!autosave || typeof msg.xml !== 'string') return [];
          changes++;
          const t = now();
          draft = { xml: msg.xml, first: draft?.first ?? t, last: t };
          post({ action: 'status', modified: false });
          return [];
        }
        case 'save': {
          if (typeof msg.xml !== 'string') return [];
          const ref = ++refs;
          saving = { xml: msg.xml, exit: msg.exit === true || (saving?.exit ?? false), mark: changes, ref };
          draft = null;
          post({ action: 'status', messageKey: 'saving', modified: false });
          post({ action: 'export', format: 'svg', ref });
          return [{ type: 'export-svg' }];
        }
        case 'export':
          return exported(msg);
        case 'exit':
          if (saving) {
            exitAfterSave = true;
            return [];
          }
          if (changes > clean && changes <= writing) return [{ type: 'exit', modified: false, writing: true }];
          return [{ type: 'exit', modified: changes > clean }];
        default:
          return [];
      }
    },

    tick() {
      if (state === 'starting' && now() - startedAt >= INIT_TIMEOUT_MS) {
        state = 'failed';
        return [{ type: 'failed' }];
      }
      if (!open() || !draft) return [];
      const t = now();
      if (t - draft.last < DRAFT_DEBOUNCE_MS && t - draft.first < DRAFT_MAX_WAIT_MS) return [];
      const out = draft.xml;
      draft = null;
      return [{ type: 'draft', xml: out }];
    },

    saved(mark) {
      clean = Math.max(clean, mark);
      if (open()) post({ action: 'status', messageKey: 'allChangesSaved', modified: false });
    },

    saveFailed() {
      // Not written: what it held is unsaved again
      writing = clean;
      if (open()) post({ action: 'status', messageKey: 'unsavedChanges', modified: false });
    },

    exportAs(format, exportOpts = {}) {
      const ref = ++refs;
      exports.set(ref, format);
      post({ action: 'export', format, ref, ...(exportOpts.scale ? { scale: exportOpts.scale } : {}) });
    },

    flush() {
      if (!open() || !draft) return [];
      const out = draft.xml;
      draft = null;
      return [{ type: 'draft', xml: out }];
    },

    close() {
      state = 'closed';
      draft = null;
      saving = null;
    },
  };
}
