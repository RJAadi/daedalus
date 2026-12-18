/**
 * Event bus for server-side event propagation
 */

import type { ServerEvent } from '../../shared/src/types.ts';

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
