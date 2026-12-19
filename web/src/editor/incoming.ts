/**
 * Files and diagram text coming into the page, dropped or pasted: the one
 * place that looks at what came and says what it is. So far: draw.io
 * diagrams (a `.drawio`, `.drawio.svg`, `.drawio.png` or `.xml` file, or
 * draw.io XML text such as `<mxfile …>`); other files are left alone.
 *
 * - `incomingOf` reads what came (files are read, so it answers later).
 * - `incomingPlugin` takes them into a box's text: a drop at the drop point,
 *   a paste where the selection was (it is cleared at once). The diagram is
 *   made by the host and goes in where that point is by then, as the text
 *   moves around it; a box closed meanwhile gets nothing. A pasted file that
 *   turns out to be nothing of these pastes as the text the clipboard had.
 * - The page uses `incomingOf` for a drop on an empty spot (a new box there).
 */

import type { Node as PmNode } from 'prosemirror-model';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { schema, type Id } from '@daedalus/shared';
import { isDiagramText, readDiagramFile } from '../diagram/sniff.ts';

/** Something that came in: a diagram, as the editor loads it (its text, or a PNG as a data URI). */
export type Incoming = { kind: 'diagram'; source: string };

export interface IncomingHost {
  /** Make a diagram of what came; its id, or null when it couldn't be made (the host told the user). */
  importDiagram(source: string): Promise<Id | null>;
}

/** The files a drop or paste carries. */
export const filesOf = (data: DataTransfer | null | undefined): File[] => Array.from(data?.files ?? []);

/** What came in, from the files and the text of a drop or paste: the diagrams among them, in order. */
export async function incomingOf(input: { files: File[]; text?: string }): Promise<Incoming[]> {
  if (input.files.length) {
    const read = await Promise.all(input.files.map((file) => readDiagramFile(file).catch(() => null)));
    return read.filter((source): source is string => source !== null).map((source) => ({ kind: 'diagram', source }));
  }
  return input.text && isDiagramText(input.text) ? [{ kind: 'diagram', source: input.text }] : [];
}

/** The nodes for what came in (those the host could make). */
async function nodesFor(items: Incoming[], host: IncomingHost): Promise<PmNode[]> {
  const ids = await Promise.all(items.map((item) => host.importDiagram(item.source)));
  return ids.filter((id): id is Id => id !== null).map((id) => schema.nodes.diagram.create({ diagramId: id, displayWidth: null }));
}

// ---- Into a box's text ----

const key = new PluginKey<Map<number, number>>('daedalus-incoming');

type Meta = { add: { ticket: number; pos: number } } | { done: number };

/** Where each awaited insert goes, mapped through every change since. */
function waiting(state: EditorState): Map<number, number> {
  return key.getState(state) ?? new Map();
}

export function incomingPlugin(host: IncomingHost): Plugin {
  let tickets = 0;

  function take(view: EditorView, tr: Transaction, pos: number, read: Promise<Incoming[]>, fallback?: { text: string; html: string }) {
    const ticket = ++tickets;
    view.dispatch(tr.setMeta(key, { add: { ticket, pos } } satisfies Meta));
    void (async () => {
      let nodes: PmNode[] = [];
      let items: Incoming[] = [];
      try {
        items = await read;
        // A box closed while its files were read makes nothing
        nodes = items.length && !view.isDestroyed ? await nodesFor(items, host) : [];
      } catch (error) {
        console.warn('Couldn’t take what came in', error);
      }
      if (view.isDestroyed) return;
      const at = waiting(view.state).get(ticket);
      let out = view.state.tr.setMeta(key, { done: ticket } satisfies Meta);
      if (at !== undefined) {
        for (const node of [...nodes].reverse()) out = out.replaceRangeWith(at, at, node);
      }
      view.dispatch(out.scrollIntoView());
      // Files that were nothing of these: the clipboard's text goes in as a paste would
      if (!items.length && fallback && at !== undefined) {
        view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at))));
        if (fallback.html) view.pasteHTML(fallback.html);
        else if (fallback.text) view.pasteText(fallback.text);
      }
    })();
  }

  return new Plugin({
    key,
    state: {
      init: () => new Map<number, number>(),
      apply(tr, map) {
        const meta = tr.getMeta(key) as Meta | undefined;
        if (!map.size && !meta) return map;
        const next = new Map<number, number>();
        for (const [ticket, pos] of map) next.set(ticket, tr.mapping.map(pos));
        if (meta && 'add' in meta) next.set(meta.add.ticket, meta.add.pos);
        if (meta && 'done' in meta) next.delete(meta.done);
        return next;
      },
    },
    props: {
      handlePaste(view, event) {
        const data = event.clipboardData;
        const files = filesOf(data);
        const text = data?.getData('text/plain') ?? '';
        if (!files.length && !isDiagramText(text)) return false;
        const tr = view.state.tr.deleteSelection();
        take(view, tr, tr.selection.from, incomingOf({ files, text }), files.length ? { text, html: data?.getData('text/html') ?? '' } : undefined);
        return true;
      },
      handleDrop(view, event, _slice, moved) {
        const files = filesOf(event.dataTransfer);
        if (moved || !files.length) return false;
        event.preventDefault();
        const found = view.posAtCoords({ left: event.clientX, top: event.clientY });
        const pos = found ? found.pos : view.state.selection.from;
        take(view, view.state.tr, pos, incomingOf({ files }));
        return true;
      },
    },
  });
}
