/**
 * Types only the web app uses, shared between its parts: what language a code
 * block was detected as, box rectangles and sizes on the page, the page tree,
 * find-on-page matches, a code block's indent, and where a navigation row's
 * menu opens.
 */

import type { Id, LanguageId, Page } from '@daedalus/shared';

/** A language guess for a code block: by a rule, by the model, or none. */
export type Detection = { id: LanguageId; confidence: number; by: 'rule' | 'model' | 'none' };

/** A box's rectangle on the page, in px. */
export type Rect = { x: number; y: number; w: number; h: number };

export type Size = { w: number; h: number };

/** A section's pages as a tree: each page with its subpages. */
export type TreeNode = { page: Page; children: TreeNode[] };

/** A find-on-page match: its box, whether it is in text or in a code block, and its positions in the box's document (a code match's too: its block's offsets are these less where the block's text starts). */
export type Match = { boxId: Id; kind: 'text' | 'code'; from: number; to: number };

/** A code block's indent unit: a tab, or N spaces. */
export type IndentInfo = { unit: string };

/** Where a navigation row's menu opens: under the row (or its more button), or at the pointer. */
export type RowMenuAt = { anchor: HTMLElement; at?: { x: number; y: number } };
