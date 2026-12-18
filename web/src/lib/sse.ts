/**
 * The event stream, with reconnect. A dropped stream is tried again with a
 * growing backoff. `onOpen` runs each time it is open, the first time too
 * (the app bootstraps then, lib/live.ts); `onReconnect` only when it is open
 * again after a drop, not on every try while the server is down. `onDrop`
 * runs each time it drops or a try is refused: an EventSource can't see the
 * status, so a refusal for a session that is over (401) is found by asking
 * (the app checks whether it is still signed in).
 */

import type { ServerEvent } from '@daedalus/shared';
import { api } from './api.ts';

export interface EventHandlers {
  onEvent: (event: ServerEvent) => void;
  onReconnect?: () => void;
  onDrop?: () => void;
  onOpen?: () => void;
}

export function connectEvents({ onEvent, onReconnect = () => {}, onDrop = () => {}, onOpen = () => {} }: EventHandlers): () => void {
  let eventSource: EventSource | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let backoffMs = 1000;
  const maxBackoffMs = 30000;
  /** The stream dropped since it was last open. */
  let dropped = false;
  let closed = false;

  function connect() {
    eventSource = new EventSource(api.eventsUrl);

    eventSource.onmessage = (e) => {
      if (!e.data) return;
      let event: ServerEvent;
      try {
        event = JSON.parse(e.data);
      } catch {
        return;
      }
      onEvent(event);
    };

    eventSource.onerror = () => {
      eventSource?.close();
      eventSource = null;
      dropped = true;
      onDrop();
      if (closed) return;
      reconnectTimer = setTimeout(() => {
        connect();
        backoffMs = Math.min(backoffMs * 1.5, maxBackoffMs);
      }, backoffMs);
    };

    eventSource.onopen = () => {
      backoffMs = 1000;
      onOpen();
      if (dropped) {
        dropped = false;
        onReconnect();
      }
    };
  }

  connect();

  return () => {
    closed = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
  };
}
