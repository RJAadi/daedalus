/**
 * Layers that render at the end of <body> (a menu, a popover) but belong to
 * the control that opened them: focus in one counts as focus where its
 * owner is. A box's editor uses this, so opening a code block's language
 * menu doesn't count as leaving the box.
 *
 * `ownLayer(layer, owner)` records the layer's owner until the function it
 * returns is called (the layer is going). While it is recorded, focus going
 * out of the layer, and the layer going, are told to the owner as a
 * `LAYER_LEFT` event that bubbles from it (`detail`: where focus went, or
 * null when it isn't known yet). `within(root, node)` says whether a node
 * is inside `root`, directly or through layers opened from inside it.
 */

export const LAYER_LEFT = 'daedalus:layer-left';

const owners = new WeakMap<Element, Element>();

/** The layer a node is in, when it is in one that has an owner. */
function layerOf(node: Node): Element | null {
  for (let el: Element | null = node instanceof Element ? node : node.parentElement; el; el = el.parentElement) {
    if (owners.has(el)) return el;
  }
  return null;
}

/** Whether `node` is inside `root`, or inside a layer opened from inside it (however many layers deep). */
export function within(root: Element, node: unknown): boolean {
  let at = node instanceof Node ? node : null;
  for (let depth = 0; at && depth < 16; depth++) {
    if (root.contains(at)) return true;
    const layer = layerOf(at);
    at = layer ? (owners.get(layer) ?? null) : null;
  }
  return false;
}

function tell(owner: Element, to: EventTarget | null): void {
  if (owner.isConnected) owner.dispatchEvent(new CustomEvent(LAYER_LEFT, { bubbles: true, detail: to }));
}

/** `layer` belongs to `owner` until the returned function is called. */
export function ownLayer(layer: HTMLElement, owner: HTMLElement): () => void {
  owners.set(layer, owner);
  const left = (e: FocusEvent) => {
    const to = e.relatedTarget;
    if (to instanceof Node && layer.contains(to)) return;
    tell(owner, to);
  };
  layer.addEventListener('focusout', left);
  return () => {
    layer.removeEventListener('focusout', left);
    if (!owners.has(layer)) return;
    owners.delete(layer);
    tell(owner, null);
  };
}
