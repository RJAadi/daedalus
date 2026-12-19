/**
 * An image in a box's document: a ProseMirror node view over the `image`
 * node (`assetId`, `displayWidth`, `alt`). It shows `/api/assets/:id` as a
 * figure (editor/Figure.svelte): at its own size, scaled down to fit the
 * box, or at the display width the corner handle set (an edit of the box,
 * undone with the box's undo). A click selects it and Delete removes it, as
 * any selected node; a double-click, or Enter while it is selected, opens it
 * full size (Viewer.svelte), and Escape closes that.
 */

import type { Node as PmNode } from 'prosemirror-model';
import type { EditorView, NodeView } from 'prosemirror-view';
import { mount, unmount } from 'svelte';
import type { Id } from '@daedalus/shared';
import Figure, { FigureState } from '../editor/Figure.svelte';
import { IMAGE_FAILED } from '../editor/figureWords.ts';
import { OPEN_FIGURE } from '../editor/keymap.ts';
import { api } from '../lib/api.ts';
import Viewer from './Viewer.svelte';

/** An image's name when it has none of its own. */
const UNNAMED = 'Image';

export class ImageView implements NodeView {
  dom: HTMLElement;
  private node: PmNode;
  private readonly view: EditorView;
  private readonly getPos: () => number | undefined;
  private readonly figure = new FigureState();
  private app: ReturnType<typeof mount> | null;
  private viewer: ReturnType<typeof mount> | null = null;

  constructor(node: PmNode, view: EditorView, getPos: () => number | undefined) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;
    this.dom = document.createElement('div');
    this.dom.className = 'image';
    this.dom.contentEditable = 'false';
    this.show();
    this.dom.addEventListener(OPEN_FIGURE, () => this.open());
    this.app = mount(Figure, {
      target: this.dom,
      props: { state: this.figure, icon: 'image', failed: IMAGE_FAILED, onresize: (width: number) => this.setWidth(width), onopen: () => this.open() },
    });
  }

  private show() {
    const id = this.node.attrs.assetId as Id;
    this.dom.dataset.assetId = id;
    this.figure.src = api.assets.url(id);
    this.figure.alt = (this.node.attrs.alt as string) || UNNAMED;
    this.figure.width = (this.node.attrs.displayWidth as number | null) ?? null;
  }

  private setWidth(width: number) {
    const pos = this.getPos();
    if (pos === undefined) return;
    this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, displayWidth: width }));
  }

  /** Full size, over the page; Escape (or Close) gives focus back to the box. */
  private open() {
    if (this.viewer) return;
    this.viewer = mount(Viewer, {
      target: document.body,
      props: { src: this.figure.src, alt: this.figure.alt, onclose: () => this.close() },
    });
  }

  private close() {
    if (this.viewer) void unmount(this.viewer);
    this.viewer = null;
  }

  update(node: PmNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.show();
    return true;
  }

  selectNode(): void {
    this.figure.selected = true;
  }

  deselectNode(): void {
    this.figure.selected = false;
  }

  /** The corner handle is the view's own; a press on the picture selects it (ProseMirror's). */
  stopEvent(event: Event): boolean {
    const target = event.target;
    return target instanceof Element && !!target.closest('.fig-handle');
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    this.close();
    if (this.app) void unmount(this.app);
    this.app = null;
  }
}

/** An image view for a box's editor. */
export const imageView = (node: PmNode, view: EditorView, getPos: () => number | undefined) => new ImageView(node, view, getPos);
