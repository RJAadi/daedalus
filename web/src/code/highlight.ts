/**
 * Code highlighting in the theme's code palette: one Fluent token per
 * highlight tag, tuned apart for light and dark, each reading at 4.5:1 or
 * more on the code surface (on all four presets' dark surfaces). The colours
 * are the ones theme/roles.ts gives as `--hl-*` (highlightRoles). Untagged
 * code is the surface's own text colour. Comments stay upright: no italic
 * face is bundled, so none is faked.
 *
 * A code editor follows the page between light and dark (`data-mode` on the
 * root, set by the theme) without being rebuilt.
 */

import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Compartment, type Extension } from '@codemirror/state';
import { ViewPlugin, type EditorView } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { highlightRoles } from '../theme/roles.ts';

export type Mode = 'light' | 'dark';

const styles: Partial<Record<Mode, HighlightStyle>> = {};

export function highlightStyle(mode: Mode): HighlightStyle {
  const known = styles[mode];
  if (known) return known;
  const c = highlightRoles(mode);
  const style = HighlightStyle.define([
    { tag: t.keyword, color: c['--hl-keyword'] },
    { tag: [t.string, t.special(t.string), t.regexp, t.labelName], color: c['--hl-string'] },
    { tag: t.number, color: c['--hl-number'] },
    { tag: [t.bool, t.atom], color: c['--hl-bool'] },
    { tag: t.null, color: c['--hl-null'] },
    { tag: t.comment, color: c['--hl-comment'] },
    { tag: t.variableName, color: c['--hl-variable'] },
    { tag: t.propertyName, color: c['--hl-property'] },
    { tag: [t.typeName, t.className, t.namespace], color: c['--hl-type'] },
    { tag: [t.function(t.variableName), t.function(t.propertyName)], color: c['--hl-function'] },
    { tag: t.operator, color: c['--hl-operator'] },
    { tag: t.meta, color: c['--hl-meta'] },
    { tag: t.attributeName, color: c['--hl-attribute'] },
    { tag: t.tagName, color: c['--hl-tag'] },
    // Markdown: weight only (the code face has real weights; it has no italic)
    { tag: [t.heading, t.strong], fontWeight: '600' },
  ]);
  styles[mode] = style;
  return style;
}

/** The page's mode, as the theme set it on the root. */
const pageMode = (): Mode => (typeof document !== 'undefined' && document.documentElement.dataset.mode === 'dark' ? 'dark' : 'light');

const palette = new Compartment();
const live = new Set<EditorView>();
let watcher: MutationObserver | null = null;
let shown: Mode = 'light';

/** One watch on the root for every open code editor: light ↔ dark swaps their palette. */
function watchMode(): void {
  if (watcher || typeof MutationObserver === 'undefined') return;
  shown = pageMode();
  watcher = new MutationObserver(() => {
    const mode = pageMode();
    if (mode === shown) return;
    shown = mode;
    const style = syntaxHighlighting(highlightStyle(mode));
    for (const view of live) view.dispatch({ effects: palette.reconfigure(style) });
  });
  watcher.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode'] });
}

const follow = ViewPlugin.define((view) => {
  live.add(view);
  watchMode();
  return {
    destroy() {
      live.delete(view);
    },
  };
});

/** Highlighting in the page's current palette, following it as the mode changes. */
export function codeHighlighting(): Extension {
  return [palette.of(syntaxHighlighting(highlightStyle(pageMode()))), follow];
}
