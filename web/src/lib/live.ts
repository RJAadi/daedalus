/**
 * Keeping the tree live: the event stream opens first, and each time it is
 * open (the first time too) the tree is brought in step with a bootstrap.
 * The server subscribes a stream before it answers, so every change after the
 * open is either in that snapshot or arrives as an event and is applied over
 * it (state.svelte.ts). While the stream is down the save status says Offline.
 * The network coming back or the tab being shown again (lib/wake.ts) tries
 * the tree's waiting retry at once, and `onWake` (the saver's) too; the
 * stream does the same for its own.
 */

import { connectEvents } from './sse.ts';
import type { AppState } from './state.svelte.ts';
import { onWake as whenWoken } from './wake.ts';

export interface LiveOptions {
  /** The stream dropped or was refused (the app asks whether it is still signed in). */
  onDrop?: () => void;
  /** The network is back or the tab is shown again: retry what waits (the saver's writes). */
  onWake?: () => void;
}

/** Go live; returns the function that closes the stream. */
export function goLive(app: AppState, { onDrop, onWake }: LiveOptions = {}): () => void {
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
  const stopWake = whenWoken(() => {
    app.wake();
    onWake?.();
  });
  return () => {
    stopWake();
    disconnect();
    app.connected = false;
  };
}
