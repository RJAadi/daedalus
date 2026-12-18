/**
 * Keeping the tree live: the event stream opens first, and each time it is
 * open (the first time too) the tree is brought in step with a bootstrap.
 * The server subscribes a stream before it answers, so every change after the
 * open is either in that snapshot or arrives as an event and is applied over
 * it (state.svelte.ts). While the stream is down the save status says Offline.
 */

import { connectEvents } from './sse.ts';
import type { AppState } from './state.svelte.ts';

export interface LiveOptions {
  /** The stream dropped or was refused (the app asks whether it is still signed in). */
  onDrop?: () => void;
}

/** Go live; returns the function that closes the stream. */
export function goLive(app: AppState, { onDrop }: LiveOptions = {}): () => void {
  const disconnect = connectEvents({
    onEvent: (event) => app.applyEvent(event),
    onOpen: () => {
      app.connected = true;
      app.resync();
    },
    onDrop: () => {
      app.connected = false;
      onDrop?.();
    },
  });
  return () => {
    disconnect();
    app.connected = false;
  };
}
