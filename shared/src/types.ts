// Core type aliases
export type Id = string; // ULIDs
export type ISO = string; // ISO-8601 UTC

// ProseMirror document JSON
export type DocJSON = { type: 'doc'; content?: unknown[] };

// Fluent color keys (Fluent 2 shared colors)
export const FLUENT_COLOR_KEYS = [
  'darkRed',
  'burgundy',
  'cranberry',
  'red',
  'darkOrange',
  'bronze',
  'pumpkin',
  'orange',
  'peach',
  'marigold',
  'yellow',
  'gold',
  'brass',
  'brown',
  'darkBrown',
  'lime',
  'forest',
  'seafoam',
  'lightGreen',
  'green',
  'darkGreen',
  'lightTeal',
  'teal',
  'darkTeal',
  'cyan',
  'steel',
  'lightBlue',
  'blue',
  'royalBlue',
  'darkBlue',
  'cornflower',
  'navy',
  'lavender',
  'purple',
  'darkPurple',
  'orchid',
  'grape',
  'berry',
  'lilac',
  'pink',
  'hotPink',
  'magenta',
  'plum',
  'beige',
  'mink',
  'silver',
  'platinum',
  'anchor',
  'charcoal',
] as const;

export type FluentColorKey = typeof FLUENT_COLOR_KEYS[number];

// Language identifiers for code blocks
export type LanguageId =
  | 'shell'
  | 'powershell'
  | 'json'
  | 'yaml'
  | 'python'
  | 'javascript'
  | 'typescript'
  | 'go'
  | 'sql'
  | 'hcl'
  | 'dockerfile'
  | 'xml'
  | 'markdown'
  | 'plain';

// Base entity with common fields
export interface Base {
  id: Id;
  owner: string;
  createdAt: ISO;
  updatedAt: ISO;
}

// Notebook entity
export interface Notebook extends Base {
  name: string;
  color: FluentColorKey;
  position: string;
  deletedAt: ISO | null;
  version: number;
}

// Section entity
export interface Section extends Base {
  notebookId: Id;
  name: string;
  color: FluentColorKey;
  position: string;
  deletedAt: ISO | null;
  version: number;
}

// Page entity
export interface Page extends Base {
  sectionId: Id;
  parentPageId: Id | null;
  title: string;
  pageDate: ISO;
  position: string;
  deletedAt: ISO | null;
  version: number;
}

// Box entity
export interface Box extends Base {
  pageId: Id;
  x: number;
  y: number;
  width: number | null;
  z: number;
  geomVersion: number;
  doc: DocJSON;
  docVersion: number;
  conflictOf: Id | null;
}

// Diagram metadata
export interface DiagramMeta {
  id: Id;
  version: number;
  hasDraft: boolean;
  createdAt: ISO;
  updatedAt: ISO;
}

// Full diagram with XML
export interface DiagramFull extends DiagramMeta {
  xml: string;
  draftXml: string | null;
  /** The version the draft's editor was working from; null exactly when draftXml is. */
  draftBaseVersion: number | null;
}

/** The image types an upload may be (SVG is not one: it can carry script). */
export const ASSET_MIMES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;

/**
 * The header a non-JSON upload (`POST /api/assets`, `POST /api/restore`) must
 * carry, with the value `1`. A page on another site can't send a custom header
 * without a CORS preflight, which the server never grants, so it shows the
 * request came from the app.
 */
export const UPLOAD_HEADER = 'X-Daedalus-Upload';

// Asset (uploaded image)
export interface Asset {
  id: Id;
  sha256: string;
  mime: (typeof ASSET_MIMES)[number];
  size: number;
  filename: string;
  createdAt: ISO;
}

// Page content response
export interface PageContent {
  page: Page;
  boxes: Box[];
  diagrams: DiagramMeta[];
}

// Trash types
export type TrashKind = 'notebook' | 'section' | 'page';

export interface TrashEntry {
  kind: TrashKind;
  id: Id;
  name: string;
  path: string[];
  deletedAt: ISO;
  /** A notebook's or section's colour (Trash shows its disc or dot). */
  color?: FluentColorKey;
  /** What went to Trash with a notebook (its sections and their pages) or a section (its pages). */
  counts?: { sections?: number; pages?: number };
}

/** A backup in $DATA_DIR/backups, as `GET /api/backups` lists it (newest first). */
export interface BackupEntry {
  /** `daedalus-YYYYMMDD-HHMMSS.zip`, the time in UTC. */
  name: string;
  size: number;
  createdAt: ISO;
}

// Search result
/** What a search hit matched: a page's title, or a box's text, code or diagram labels. */
export type SearchHitKind = 'title' | 'text' | 'code' | 'diagram';

export interface SearchHit {
  pageId: Id;
  boxId: Id | null; // null: the title matched
  kind: SearchHitKind; // the snippet comes from this part
  title: string;
  path: [string, string]; // [notebook, section]
  snippet: string; // marks: \u0002…\u0003
}

// Entity names for events
export type EntityName = 'notebook' | 'section' | 'page' | 'box' | 'diagram';

// Server-sent events
export type ServerEvent =
  | { type: 'upsert'; entity: EntityName; data: unknown }
  | { type: 'delete'; entity: EntityName; id: Id }
  | { type: 'settings'; data: Settings }
  | { type: 'reset' };

// Bootstrap response
export interface Bootstrap {
  serverTime: ISO;
  version: string;
  drawioVersion: string;
  notebooks: Notebook[];
  sections: Section[];
  pages: Page[];
  settings: Settings;
  auth: {
    required: boolean;
    exposedWithoutPasscode: boolean;
  };
}

// Application settings
export interface Settings {
  theme: {
    preset: 'communication' | 'teal' | 'sunset' | 'berry' | 'custom';
    mode: 'light' | 'dark' | 'auto';
    highContrast: boolean;
    customKey: string | null;
  };
  display: {
    motion: 'system' | 'full' | 'reduced' | 'off';
  };
  page: {
    background: 'plain' | 'dots' | 'ruled';
    codeFontSize: number;
  };
  editor: {
    snap: boolean;
    indentWidth: 2 | 4 | 8;
    lineNumbers: boolean;
    spellcheck: boolean;
  };
  trash: {
    retentionDays: 7 | 14 | 30 | 60 | 90;
  };
  backup: {
    schedule: 'off' | 'daily' | 'weekly';
    at: string;
    retention: number;
  };
  security: {
    sessionDays: number;
  };
}

// Geometry subset for box positioning
export type Geometry = Pick<Box, 'x' | 'y' | 'width' | 'z'>;
