/**
 * The code editor's setup, built to keep code exactly as typed or pasted:
 *
 * - nothing completes, closes or corrects what is typed: no auto-closing
 *   brackets or tags, no completion, no re-indenting as a line is typed,
 *   spell-check, autocorrect and autocapitalise off, and the page's
 *   translation and writing helpers kept out of the text;
 * - CodeMirror's only change to text is line breaks: CRLF and CR become LF
 *   as text comes in;
 * - long lines never wrap (the block scrolls sideways);
 * - Enter keeps the line's own indentation (not the language's idea of the
 *   next line's); Tab indents with the block's indent unit (at the caret, or
 *   every selected line) and Shift-Tab outdents the lines by deleting only:
 *   a line's last tab, or its spaces back to the previous stop, so a tabbed
 *   line keeps its tabs and a spaced one its spaces; nothing re-indents
 *   lines the language's way;
 * - the app's chords are left to the app: `Ctrl+E` (search; on a Mac
 *   CodeMirror would take it as "end of line"), `Ctrl+\`, the `Ctrl+Alt`
 *   page chords, `Alt+Shift+Up/Down` (which never copy lines here; `Alt+Up/Down`
 *   still move them), and Escape (which leaves the box).
 *
 * Language, indent unit, line numbers and font size each sit in a
 * compartment, so a block switches them without being rebuilt.
 */

import { defaultKeymap, indentLess, indentMore, indentSelection, insertNewlineKeepIndent } from '@codemirror/commands';
import { getIndentUnit, indentUnit } from '@codemirror/language';
import {
  Compartment,
  countColumn,
  EditorSelection,
  EditorState,
  type ChangeSpec,
  type Extension,
  type StateEffect,
} from '@codemirror/state';
import { EditorView, keymap, lineNumbers as gutter, type Command, type KeyBinding } from '@codemirror/view';
import type { LanguageId } from '@daedalus/shared';
import { findHighlight } from '../search/find.ts';
import type { IndentInfo } from '../types.ts';
import { codeHighlighting } from './highlight.ts';
import { loadedLanguage } from './languages.ts';

export interface CmOptions {
  language: LanguageId;
  indent: IndentInfo;
  lineNumbers: boolean;
  fontSize: number;
}

const compartments = {
  language: new Compartment(),
  indent: new Compartment(),
  lineNumbers: new Compartment(),
  fontSize: new Compartment(),
};

/** The code line height for a font size: about 1.43 times it, rounded to an even pixel (14 → 20). */
export const lineHeightFor = (size: number): number => Math.round((size * 1.43) / 2) * 2;

/** Tab: the indent unit at the caret (spaces up to the next stop), or every selected line indented by it. */
const indentAtCaret: Command = (view) => {
  const { state } = view;
  if (state.selection.ranges.some((r) => !r.empty)) return indentMore(view);
  const unit = state.facet(indentUnit);
  const changes = state.changeByRange((range) => {
    let insert = unit;
    if (unit !== '\t') {
      const line = state.doc.lineAt(range.head);
      const column = countColumn(line.text.slice(0, range.head - line.from), state.tabSize);
      insert = ' '.repeat(unit.length - (column % unit.length));
    }
    return { changes: { from: range.head, insert }, range: EditorSelection.cursor(range.head + insert.length) };
  });
  view.dispatch(state.update(changes, { scrollIntoView: true, userEvent: 'input.indent' }));
  return true;
};

/**
 * Shift-Tab (and Mod-[): each line touched by the selection loses one step of
 * indentation by deletion alone. Leading whitespace ending in a tab loses
 * that tab; ending in spaces, it loses them back to the previous indent stop
 * (never more than the spaces there). CodeMirror's own `indentLess` rebuilds
 * the whitespace in the block's unit, turning tabs into spaces or back.
 */
const outdent: Command = (view) => {
  const { state } = view;
  const width = getIndentUnit(state);
  let done = -1;
  const tr = state.changeByRange((range) => {
    const changes: ChangeSpec[] = [];
    for (let pos = range.from; pos <= range.to; ) {
      const line = state.doc.lineAt(pos);
      if (line.number > done && (range.empty || range.to > line.from)) {
        done = line.number;
        const lead = /^[ \t]*/.exec(line.text)![0];
        if (lead.endsWith('\t')) {
          changes.push({ from: line.from + lead.length - 1, to: line.from + lead.length });
        } else if (lead) {
          const column = countColumn(lead, state.tabSize);
          // Only the run of spaces at the end: a tab before it is never part of the deletion
          const spaces = lead.length - lead.replace(/ +$/, '').length;
          const back = Math.min(spaces, column % width || width);
          changes.push({ from: line.from + lead.length - back, to: line.from + lead.length });
        }
      }
      pos = line.to + 1;
    }
    const set = state.changes(changes);
    return { changes, range: EditorSelection.range(set.mapPos(range.anchor, 1), set.mapPos(range.head, 1)) };
  });
  if (!tr.changes.empty) view.dispatch(state.update(tr, { scrollIntoView: true, userEvent: 'delete.dedent' }));
  return true;
};

/**
 * Keys CodeMirror's default keymap binds that are someone else's here, or replaced below:
 * the app's chords (Escape, the line-copying Alt-Shift arrows), the keys the block itself
 * handles (Mod-Enter, Enter), and re-indenting the selection the language's way.
 */
const LEFT_OUT = new Set(['Escape', 'Mod-Enter', 'Enter', 'Shift-Alt-ArrowUp', 'Shift-Alt-ArrowDown']);
const REWRITES = new Set<Command>([indentSelection]);

/** The code keys: CodeMirror's defaults (moving, selecting, deleting, comment toggling) minus the app's chords. */
export const CODE_KEYS: readonly KeyBinding[] = [
  { key: 'Enter', run: insertNewlineKeepIndent, shift: insertNewlineKeepIndent },
  { key: 'Tab', run: indentAtCaret, shift: outdent, preventDefault: true },
  ...defaultKeymap
    .filter((b) => ![b.key, b.mac, b.win, b.linux].some((name) => name !== undefined && LEFT_OUT.has(name)))
    .filter((b) => !(b.run && REWRITES.has(b.run)))
    .map((b) => (b.run === indentLess ? { ...b, run: outdent } : b)),
];

/** Text as it is: the content takes no corrections, translations or writing suggestions. */
const asTyped = EditorView.contentAttributes.of({
  spellcheck: 'false',
  autocorrect: 'off',
  autocapitalize: 'off',
  translate: 'no',
  'data-gramm': 'false',
  'data-gramm_editor': 'false',
  'data-enable-grammarly': 'false',
});

/** The code surface: the code font set so columns never drift, no ligatures, the gutter on the surface. */
const surface = EditorView.theme({
  '&': {
    backgroundColor: 'transparent',
    color: 'var(--md-sys-color-on-surface)',
    fontSize: 'var(--code-size, 14px)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--font-code)',
    lineHeight: 'var(--code-line, 20px)',
    textRendering: 'geometricPrecision',
    fontVariantLigatures: 'none',
    fontFeatureSettings: '"calt" 0, "liga" 0',
  },
  '.cm-content': { padding: '4px 0 12px', caretColor: 'var(--md-sys-color-primary)' },
  '.cm-line': { padding: '0 16px' },
  '.cm-gutters': {
    backgroundColor: 'var(--code-bg)',
    color: 'var(--md-sys-color-on-surface-3)',
    border: 'none',
  },
  '.cm-gutter': { paddingBottom: '12px' },
  '.cm-lineNumbers .cm-gutterElement': {
    minWidth: '40px',
    padding: '0 12px 0 16px',
    textAlign: 'right',
    fontVariantNumeric: 'tabular-nums',
  },
  '.cm-gutters ~ .cm-content .cm-line, .cm-gutters + .cm-content .cm-line': { paddingLeft: '4px' },
  // Selection: primary at 28% over the surface; the token colours stay
  '.cm-content ::selection, .cm-content::selection': {
    backgroundColor: 'color-mix(in srgb, var(--md-sys-color-primary) 28%, transparent)',
  },
});

const fontSizeOf = (size: number) =>
  EditorView.editorAttributes.of({ style: `--code-size: ${size}px; --code-line: ${lineHeightFor(size)}px` });

const lineNumbersOf = (on: boolean): Extension => (on ? gutter() : []);

export function cmExtensions(opts: CmOptions): Extension[] {
  return [
    EditorState.tabSize.of(4),
    compartments.language.of(loadedLanguage(opts.language) ?? []),
    compartments.indent.of(indentUnit.of(opts.indent.unit)),
    compartments.lineNumbers.of(lineNumbersOf(opts.lineNumbers)),
    compartments.fontSize.of(fontSizeOf(opts.fontSize)),
    keymap.of([...CODE_KEYS]),
    asTyped,
    surface,
    codeHighlighting(),
    findHighlight(),
  ];
}

/** Effects that switch a code editor's language, indent unit, line numbers or font size. */
export const reconfigure = {
  language: (language: Extension): StateEffect<unknown> => compartments.language.reconfigure(language),
  indent: (indent: IndentInfo): StateEffect<unknown> => compartments.indent.reconfigure(indentUnit.of(indent.unit)),
  lineNumbers: (on: boolean): StateEffect<unknown> => compartments.lineNumbers.reconfigure(lineNumbersOf(on)),
  fontSize: (size: number): StateEffect<unknown> => compartments.fontSize.reconfigure(fontSizeOf(size)),
};
