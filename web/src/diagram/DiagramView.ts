/**
 * A diagram in a box's document: a ProseMirror node view over the
 * `diagram` node (`diagramId`, `displayWidth`). It shows the diagram's SVG
 * preview through <img> only (DiagramFigure.svelte), from
 * `/api/diagrams/:id/preview.svg?v=<version>-<updatedAtMs>`: the version and
 * the save time, so a newer save (here, in another tab, a restore) loads a
 * new picture. A click selects it, a double-click, Edit or Enter (selected)
 * opens the editor,
 * the corner handle sets its display width (an edit of the box, undone
 * with the box's undo), and Delete removes it from the box.
 *
 * In dark mode the preview follows the page: draw.io's export draws with
 * `light-dark()`, and an <img> takes the colour scheme of the page around it
 * (the root's `color-scheme`, set from the app's own mode), not the system's.
 */

import type { Node as PmNode } from 'prosemirror-model';
import type { EditorView, NodeView } from 'prosemirror-view';
import { mount, unmount } from 'svelte';
import type { DiagramMeta, Id } from '@daedalus/shared';
import { FigureState } from '../editor/Figure.svelte';
import { api } from '../lib/api.ts';
import { OPEN_FIGURE } from '../editor/keymap.ts';
import DiagramFigure from './DiagramFigure.svelte';
import type { DownloadFormat } from './download.ts';

/** A diagram's preview version: its version and save time, as the server's ETag has them. */
export const previewStamp = (meta: Pick<DiagramMeta, 'version' | 'updatedAt'>): string => `${meta.version}-${Date.parse(meta.updatedAt)}`;

/**
 * What the open page knows of its diagrams (from its content, its events
 * and its own saves), for their previews' addresses; it tells the diagram
 * views when one changes.
 */
export class DiagramIndex {
  private readonly metas = new Map<Id, DiagramMeta>();
  private readonly listeners = new Map<Id, Set<() => void>>();

  /** A diagram as the server has it now; an older copy heard late is dropped. A draft's write changes no preview. */
  set(meta: DiagramMeta): void {
    const known = this.metas.get(meta.id);
    if (known && meta.version < known.version) return;
    this.metas.set(meta.id, meta);
    if (!known || previewStamp(known) !== previewStamp(meta)) this.tell(meta.id);
  }

  setAll(metas: DiagramMeta[]): void {
    for (const meta of metas) this.set(meta);
  }

  /** Forget them all (a backup was restored: versions may go back); the page's content comes next. */
  clear(): void {
    this.metas.clear();
  }

  get(id: Id): DiagramMeta | undefined {
    return this.metas.get(id);
  }

  /** The preview's address (without a version while the page doesn't know it). */
  previewUrl(id: Id): string {
    const meta = this.metas.get(id);
    return api.diagrams.previewUrl(id, meta ? previewStamp(meta) : undefined);
  }

  /** Hear when a diagram's preview changes; the function returned stops it. */
  watch(id: Id, fn: () => void): () => void {
    let set = this.listeners.get(id);
    if (!set) this.listeners.set(id, (set = new Set()));
    set.add(fn);
    return () => {
      set.delete(fn);
      if (!set.size) this.listeners.delete(id);
    };
  }

  private tell(id: Id) {
    for (const fn of [...(this.listeners.get(id) ?? [])]) fn();
  }
}

/** What a box's diagrams need from the page. */
export interface DiagramHost {
  index: DiagramIndex;
  edit(id: Id): void;
  download(id: Id, format: DownloadFormat): void;
}

export class DiagramView implements NodeView {
  dom: HTMLElement;
  private node: PmNode;
  private readonly view: EditorView;
  private readonly getPos: () => number | undefined;
  private readonly host: DiagramHost;
  private readonly figure = new FigureState();
  private app: ReturnType<typeof mount> | null;
  private unwatch: () => void;

  constructor(node: PmNode, view: EditorView, getPos: () => number | undefined, host: DiagramHost) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;
    this.host = host;
    this.dom = document.createElement('div');
    this.dom.className = 'diagram';
    this.dom.contentEditable = 'false';
    this.show();
    this.unwatch = host.index.watch(this.id, () => this.show());
    this.dom.addEventListener(OPEN_FIGURE, () => host.edit(this.id));
    this.app = mount(DiagramFigure, {
      target: this.dom,
      props: {
        state: this.figure,
        actions: {
          edit: () => host.edit(this.id),
          download: (format: DownloadFormat) => host.download(this.id, format),
          remove: () => this.remove(),
          resize: (width: number) => this.setWidth(width),
        },
      },
    });
  }

  private get id(): Id {
    return this.node.attrs.diagramId as Id;
  }

  private show() {
    this.dom.dataset.diagramId = this.id;
    this.figure.alt = 'Diagram';
    this.figure.src = this.host.index.previewUrl(this.id);
    this.figure.width = (this.node.attrs.displayWidth as number | null) ?? null;
  }

  private setWidth(width: number) {
    const pos = this.getPos();
    if (pos === undefined) return;
    this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, displayWidth: width }));
  }

  private remove() {
    const pos = this.getPos();
    if (pos === undefined) return;
    this.view.dispatch(this.view.state.tr.delete(pos, pos + this.node.nodeSize).scrollIntoView());
    this.view.focus();
  }

  update(node: PmNode): boolean {
    if (node.type !== this.node.type) return false;
    const before = this.id;
    this.node = node;
    if (this.id !== before) {
      this.unwatch();
      this.unwatch = this.host.index.watch(this.id, () => this.show());
    }
    this.show();
    return true;
  }

  selectNode(): void {
    this.figure.selected = true;
  }

  deselectNode(): void {
    this.figure.selected = false;
  }

  /** The tools and the corner handle are the view's own; a press on the picture selects it (ProseMirror's). */
  stopEvent(event: Event): boolean {
    const target = event.target;
    return target instanceof Element && !!target.closest('.dg-tools, .fig-handle');
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    this.unwatch();
    if (this.app) void unmount(this.app);
    this.app = null;
  }
}

/** A diagram view for a box's editor. */
export function diagramView(host: DiagramHost) {
  return (node: PmNode, view: EditorView, getPos: () => number | undefined) => new DiagramView(node, view, getPos, host);
}
