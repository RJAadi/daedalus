/**
 * Event bus for server-side event propagation
 */

import type { ServerEvent } from '../../shared/src/types.ts';
import type { Purged } from './repo/trash.ts';

type Subscriber = (event: ServerEvent) => void;

export class EventBus {
  private subscribers: Set<Subscriber> = new Set();

  emit(event: ServerEvent): void {
    for (const subscriber of this.subscribers) {
      try {
        subscriber(event);
      } catch (error) {
        console.error('Error in event subscriber:', error);
      }
    }
  }

  /** The number of current subscribers. */
  get subscriberCount(): number {
    return this.subscribers.size;
  }

  subscribe(fn: Subscriber): () => void {
    this.subscribers.add(fn);
    return () => {
      this.subscribers.delete(fn);
    };
  }
}

/** Delete events for what a Trash purge removed: notebooks, sections, pages, then their boxes. */
export function emitPurged(bus: EventBus, purged: Purged): void {
  for (const id of purged.notebooks) bus.emit({ type: 'delete', entity: 'notebook', id });
  for (const id of purged.sections) bus.emit({ type: 'delete', entity: 'section', id });
  for (const id of purged.pages) bus.emit({ type: 'delete', entity: 'page', id });
  for (const id of purged.boxes) bus.emit({ type: 'delete', entity: 'box', id });
}
