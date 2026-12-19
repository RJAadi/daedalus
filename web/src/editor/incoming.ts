/**
 * Files and diagram text coming into the page, dropped or pasted: the one
 * place that looks at what came and says what it is.
 *
 * - A draw.io diagram: a `.drawio`, `.drawio.svg`, `.drawio.png` or `.xml`
 *   file, or draw.io XML text such as `<mxfile …>`. Files are sniffed for a
 *   diagram first, so a `.drawio.png` is a diagram and a plain PNG an image.
 * - An image: any other file. The upload checks it (a PNG, JPEG, GIF or
 *   WebP of 25 MB at most) and says so when it isn't one (image/upload.ts).
 * - A paste whose HTML has text in it beside a picture (a spreadsheet's
 *   cells, a document's lines: Excel, Word and OneNote put a picture of them
 *   on the clipboard too) is the text: only diagrams among its files count.
 *   A browser's Copy image (HTML of just the <img>, its address as text) is
 *   the picture.
 *
 * - `incomingOf` reads what came (files are read, so it answers later), and
 *   `nodesFor` makes the nodes for it: a diagram drawn and stored, an image
 *   uploaded, at the width it goes in at (image/upload.ts). One that couldn't
 *   be made is left out: the host told the user, and anything unforeseen is
 *   logged to the console.
 * - `incomingPlugin` takes them into a box's text: a drop at the drop point,
 *   a paste where the selection is. Selected text is replaced only once what
 *   came is here (a failed upload leaves the text as it was; an edit in it
 *   meanwhile keeps it, and what came goes in where it began); a selected
 *   node (a diagram, an image) is never replaced: what came goes after it.
 *   What came goes in where that point is by then, as the text moves around
 *   it; a box closed meanwhile gets nothing. A pasted file that turns out to
 *   be nothing of these pastes as the text the clipboard had. `insertFiles`
 *   takes files the same way. For the insert bar's Image, that includes files
 *   still being picked: where they go is set at the press, and the box waits
 *   (it isn't empty) until they come or the pick is cancelled. `incomingWaits`
 *   says whether a box still waits for something.
 * - The page uses `incomingOf` and `nodesFor` for a drop on an empty spot
 *   (a new box there).
 */

import type { Node as PmNode } from 'prosemirror-model';
import { NodeSelection, Plugin, PluginKey, TextSelection, type EditorState, type Selection, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { schema, type Id } from '@daedalus/shared';
import { isDiagramText, readDiagramFile } from '../diagram/sniff.ts';
import { UploadFailed, type UploadedImage } from '../image/upload.ts';

/** Something that came in: a diagram, as the editor loads it (its text, or a PNG as a data URI), or an image file. */
export type Incoming = { kind: 'diagram'; source: string } | { kind: 'image'; file: File };

export interface IncomingHost {
  /** Make a diagram of what came; its id, or null when it couldn't be made (the host told the user). */
  importDiagram(source: string): Promise<Id | null>;
  /** Upload an image: the asset and the width it goes in at. It rejects with `UploadFailed` once the host has told the user. */
  uploadImage(file: File): Promise<UploadedImage>;
  /** A box's awaited insert is done, whether or not anything went in. */
  settled?(): void;
}

/** The files a drop or paste carries. */
export const filesOf = (data: DataTransfer | null | undefined): File[] => Array.from(data?.files ?? []);

/** Whether a paste's HTML has text in it (read in an inert document: nothing in it runs or loads). */
function htmlHasText(html: string | undefined): boolean {
  return !!html && !!new DOMParser().parseFromString(html, 'text/html').body.textContent?.trim();
}

/** What came in, from the files, text and HTML of a drop or paste: the diagrams and images among them, in order. */
export async function incomingOf(input: { files: File[]; text?: string; html?: string }): Promise<Incoming[]> {
  if (input.files.length) {
    const read = await Promise.all(
      input.files.map(async (file): Promise<Incoming> => {
        const source = await readDiagramFile(file).catch(() => null);
        return source === null ? { kind: 'image', file } : { kind: 'diagram', source };
      })
    );
    // Text with a picture of it beside it: the text is what was copied
    return htmlHasText(input.html) ? read.filter((item) => item.kind === 'diagram') : read;
  }
  return input.text && isDiagramText(input.text) ? [{ kind: 'diagram', source: input.text }] : [];
}

/** The nodes for what came in, in order: those the host could make. */
export async function nodesFor(items: Incoming[], host: IncomingHost): Promise<PmNode[]> {
  const made = await Promise.all(
    items.map(async (item): Promise<PmNode | null> => {
      try {
        if (item.kind === 'diagram') {
          const id = await host.importDiagram(item.source);
          return id === null ? null : schema.nodes.diagram.create({ diagramId: id, displayWidth: null });
        }
        const { asset, displayWidth } = await host.uploadImage(item.file);
        return schema.nodes.image.create({ assetId: asset.id, displayWidth, alt: '' });
      } catch (error) {
        // A refused or failed upload has told the user why; anything else is unforeseen
        if (!(error instanceof UploadFailed)) console.warn('Couldn’t add what came in', error);
        return null;
      }
    })
  );
  return made.filter((node): node is PmNode => node !== null);
}

// ---- Into a box's text ----

/** Where an awaited insert goes: a point, or the selected text it replaces. */
type Spot = { from: number; to: number };

const key = new PluginKey<Map<number, Spot>>('daedalus-incoming');

type Meta = { add: { ticket: number; spot: Spot } } | { done: number };

type Take = (view: EditorView, spot: Spot, read: Promise<Incoming[]>, fallback?: { text: string; html: string }) => void;

/** Where each awaited insert goes, mapped through every change since. */
function waiting(state: EditorState): Map<number, Spot> {
  return key.getState(state) ?? new Map();
}

/** Whether a box's text still waits for something dropped or pasted into it (an upload, a diagram being drawn). */
export function incomingWaits(state: EditorState): boolean {
  return waiting(state).size > 0;
}

/** Where what comes in goes for a selection: after a selected node, else over the selected text (or at the caret). */
function spotOf(selection: Selection): Spot {
  if (selection instanceof NodeSelection) return { from: selection.to, to: selection.to };
  return { from: selection.from, to: selection.to };
}

/** A spot through a change: an edit inside the selected text keeps that text (what came goes in where it began). */
function mapSpot(spot: Spot, tr: Transaction): Spot {
  let { from, to } = spot;
  for (const map of tr.mapping.maps) {
    if (from < to) {
      let touched = false;
      map.forEach((start, end) => {
        if (start < to && end > from) touched = true;
      });
      if (touched) to = from;
    }
    from = map.map(from);
    to = Math.max(from, map.map(to, -1));
  }
  return { from, to };
}

export function incomingPlugin(host: IncomingHost): Plugin {
  let tickets = 0;

  const take: Take = (view, spot, read, fallback) => {
    const ticket = ++tickets;
    view.dispatch(view.state.tr.setMeta(key, { add: { ticket, spot } } satisfies Meta));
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
      const out = view.state.tr.setMeta(key, { done: ticket } satisfies Meta);
      if (at && nodes.length) {
        if (at.to > at.from) out.delete(at.from, at.to);
        for (const node of [...nodes].reverse()) out.replaceRangeWith(at.from, at.from, node);
        out.scrollIntoView();
      }
      view.dispatch(out);
      // Files that were nothing of these: the clipboard's text goes in as a paste would
      if (!items.length && fallback && at) {
        const { doc } = view.state;
        view.dispatch(view.state.tr.setSelection(TextSelection.between(doc.resolve(at.from), doc.resolve(at.to))));
        if (fallback.html) view.pasteHTML(fallback.html);
        else if (fallback.text) view.pasteText(fallback.text);
      }
      host.settled?.();
    })();
  };

  return new Plugin({
    key,
    take,
    state: {
      init: () => new Map<number, Spot>(),
      apply(tr, map) {
        const meta = tr.getMeta(key) as Meta | undefined;
        if (!map.size && !meta) return map;
        const next = new Map<number, Spot>();
        for (const [ticket, spot] of map) next.set(ticket, tr.docChanged ? mapSpot(spot, tr) : spot);
        if (meta && 'add' in meta) next.set(meta.add.ticket, meta.add.spot);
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
        const html = data?.getData('text/html') ?? '';
        take(view, spotOf(view.state.selection), incomingOf({ files, text, html }), files.length ? { text, html } : undefined);
        return true;
      },
      handleDrop(view, event, _slice, moved) {
        const files = filesOf(event.dataTransfer);
        if (moved || !files.length) return false;
        event.preventDefault();
        const found = view.posAtCoords({ left: event.clientX, top: event.clientY });
        const pos = found ? found.pos : view.state.selection.from;
        take(view, { from: pos, to: pos }, incomingOf({ files }));
        return true;
      },
    },
  });
}

/**
 * Files into a box's text as a paste puts them: where its selection is now
 * (over selected text once they are here, after a selected node), or at `at`
 * (after a code block they were dropped on). `files` can still be coming:
 * the insert bar's Image passes the pick. The box waits from now, through a
 * blur, and an empty pick puts nothing in. False when the editor doesn't
 * take files.
 */
export function insertFiles(view: EditorView, files: File[] | Promise<File[]>, at?: number): boolean {
  const run = key.get(view.state)?.spec.take as Take | undefined;
  if (!run) return false;
  run(view, at === undefined ? spotOf(view.state.selection) : { from: at, to: at }, Promise.resolve(files).then((list) => incomingOf({ files: list })));
  return true;
}
