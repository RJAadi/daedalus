/**
 * The boxes selected on the open page. A press on a box's grip selects just
 * it; with Shift it is added (or taken out again). Selected boxes move
 * together, nudge with the arrow keys and are deleted together.
 */

import { SvelteSet } from 'svelte/reactivity';
import type { Id } from '@daedalus/shared';

export class Selection {
  readonly ids = new SvelteSet<Id>();

  has(id: Id): boolean {
    return this.ids.has(id);
  }

  get size(): number {
    return this.ids.size;
  }

  /** Just this box; with `add`, this box added to the others, or taken out when it was in. */
  pick(id: Id, add = false): void {
    if (!add) {
      this.only([id]);
      return;
    }
    if (this.ids.has(id)) this.ids.delete(id);
    else this.ids.add(id);
  }

  /** Exactly these. */
  only(ids: Iterable<Id>): void {
    const next = new Set(ids);
    for (const id of [...this.ids]) if (!next.has(id)) this.ids.delete(id);
    for (const id of next) this.ids.add(id);
  }

  remove(id: Id): void {
    this.ids.delete(id);
  }

  clear(): void {
    this.ids.clear();
  }

  /** The selected ids, in no particular order. */
  list(): Id[] {
    return [...this.ids];
  }
}
