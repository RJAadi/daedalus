/**
 * The keys in a box's text (Mod is Ctrl, or ⌘ on a Mac):
 *
 * - Mod-b, Mod-i, Mod-u bold, italic, underline; Mod-Shift-x strikethrough;
 * - Mod-k a link (the link field opens);
 * - Mod-Alt-c the selection (or the line) as a code block;
 * - Tab and Shift-Tab nest and lift list items (in a list the keys stay
 *   there; elsewhere Tab is the browser's and moves focus on);
 * - in a code block, the code editor has the keys (code/CodeBlockView.ts):
 *   should one reach the box (the block not shown as an editor yet), Enter
 *   is a plain new line and Tab and Shift-Tab are not the list's, so a code
 *   block in a list item never splits or moves the item;
 * - Enter continues a list (an empty item leaves it), links an address
 *   typed before it, and after ```` ``` ```` makes a code block;
 *   Shift-Enter is a line break; Mod-Enter checks or unchecks a checklist item
 *   (in a code block it leaves the block);
 * - Enter on a selected diagram opens its editor, on a selected image its
 *   full-size view (`OPEN_FIGURE`, which the node views hear);
 * - Backspace straight after a Markdown shortcut undoes it, and at the start
 *   of a heading, list item or quote undoes that block;
 * - Mod-z undo (straight after a Markdown shortcut, it undoes the shortcut:
 *   `**bold**` comes back as typed), Mod-Shift-z and Mod-y redo.
 *
 * Mod-e is not taken: `Ctrl+E` is search everywhere, also in a box.
 * Ctrl+Alt is also AltGr, which types characters on many layouts, so the
 * Ctrl+Alt chord only counts when no AltGr is reported and the key is the
 * letter itself.
 */

import { baseKeymap, chainCommands, exitCode, newlineInCode, toggleMark } from 'prosemirror-commands';
import { redo, undo } from 'prosemirror-history';
import { undoInputRule } from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import type { Schema } from 'prosemirror-model';
import { liftListItem, sinkListItem, splitListItem } from 'prosemirror-schema-list';
import { NodeSelection, Plugin, type Command, type EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { isMac } from '../lib/keyboard.ts';
import { codeBlockFromSelection, listKindAt, resetBlockAtStart, toggleTask } from './commands.ts';
import { autolinkOnEnter, fenceOnEnter } from './inputRules.ts';

export interface KeymapHooks {
  /** Mod-k: open the link field; false when there is nothing to open it (the key then does nothing here). */
  link(): boolean;
}

/**
 * Mod-Alt-c as pressed. Elsewhere than a Mac it goes by the character, as
 * the app's own Ctrl+Alt shortcuts do: AltGr is Ctrl+Alt on Windows, so a
 * letter it types on this layout (ć) is typing, and the chord is the key c.
 */
export function isCodeBlockChord(e: KeyboardEvent, mac = isMac()): boolean {
  if (!e.altKey || e.shiftKey) return false;
  // On a Mac, Option changes the character, so the physical key decides (⌘⌥C, or ⌃⌥C where the browser keeps ⌘⌥C)
  if (mac) return (e.metaKey || e.ctrlKey) && e.code === 'KeyC';
  if (!e.ctrlKey || e.metaKey) return false;
  return e.key === 'c' || e.key === 'C';
}

/** The label for the code block chord, for tooltips. */
export const codeBlockChordLabel = (mac = isMac()) => (mac ? '⌘⌥C' : 'Ctrl+Alt+C');

/** In a list (and not in its code): Tab and Shift-Tab are the list's, whether or not the item can move. */
const inList = (state: EditorState) => listKindAt(state) !== null && !inCode(state);

/** The caret in a code block. */
const inCode = (state: EditorState) => !!state.selection.$head.parent.type.spec.code;

/** Run commands one after another, each on the state the one before left (an Enter that links, then splits). */
function then(first: Command, rest: Command): Command {
  return (state, dispatch, view) => {
    if (!view || !dispatch) return rest(state, dispatch, view);
    first(state, dispatch, view);
    return rest(view.state, dispatch, view) || view.state !== state;
  };
}

/** Asked of a picture's node view (its DOM element hears it): open it (a diagram's editor, an image full size). */
export const OPEN_FIGURE = 'daedalus:open-figure';

const FIGURES = new Set(['diagram', 'image']);

/** Enter on a selected diagram or image: it opens; nothing in the text changes. */
const openFigure: Command = (state, dispatch, view) => {
  const sel = state.selection;
  if (!(sel instanceof NodeSelection) || !FIGURES.has(sel.node.type.name)) return false;
  if (dispatch && view) view.nodeDOM(sel.from)?.dispatchEvent(new CustomEvent(OPEN_FIGURE));
  return true;
};

export function buildKeymap(schema: Schema, hooks: KeymapHooks): Plugin[] {
  const { nodes, marks } = schema;
  const items = [nodes.list_item, nodes.task_item];

  const enter = chainCommands(openFigure, then(
    autolinkOnEnter,
    chainCommands(newlineInCode, fenceOnEnter, splitListItem(nodes.list_item), splitListItem(nodes.task_item, { checked: false }), baseKeymap.Enter)
  ));

  const keys: Record<string, Command> = {
    'Mod-z': chainCommands(undoInputRule, undo),
    'Mod-Shift-z': redo,
    'Mod-y': redo,
    Backspace: chainCommands(undoInputRule, resetBlockAtStart, baseKeymap.Backspace),
    'Mod-b': toggleMark(marks.bold),
    'Mod-i': toggleMark(marks.italic),
    'Mod-u': toggleMark(marks.underline),
    'Mod-Shift-x': toggleMark(marks.strike),
    'Mod-k': () => hooks.link(),
    Enter: enter,
    'Shift-Enter': chainCommands(newlineInCode, (state, dispatch) => {
      dispatch?.(state.tr.replaceSelectionWith(nodes.hard_break.create()).scrollIntoView());
      return true;
    }),
    // Out of a code block (below it), or a checklist item checked
    'Mod-Enter': chainCommands(exitCode, toggleTask),
    Tab: (state, dispatch) => {
      if (!inList(state)) return false;
      items.some((type) => sinkListItem(type)(state, dispatch));
      return true;
    },
    'Shift-Tab': (state, dispatch) => {
      if (!inList(state)) return false;
      items.some((type) => liftListItem(type)(state, dispatch));
      return true;
    },
  };

  // Mod-Alt-c by its own check (AltGr), ahead of the keymap
  const chord = new Plugin({
    props: {
      handleKeyDown(view: EditorView, event: KeyboardEvent) {
        if (!isCodeBlockChord(event)) return false;
        return codeBlockFromSelection(view.state, view.dispatch, view);
      },
    },
  });

  const base = { ...baseKeymap };
  // Ctrl+Alt chords aren't the editor's, and Enter / Backspace are handled above
  delete base.Enter;
  delete base.Backspace;

  return [chord, keymap(keys), keymap(base)];
}
