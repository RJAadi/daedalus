/**
 * The moments worth trying the server again at once, rather than after the
 * pause a retry is waiting out: the browser says the network is back
 * (`online`), or the tab is shown again (`visibilitychange` to visible; a
 * laptop opened, a tab brought forward, where timers may have been held).
 */

/** Call `fn` at each of those moments; returns the function that stops. */
export function onWake(fn: () => void): () => void {
  const shown = () => {
    if (document.visibilityState === 'visible') fn();
  };
  window.addEventListener('online', fn);
  document.addEventListener('visibilitychange', shown);
  return () => {
    window.removeEventListener('online', fn);
    document.removeEventListener('visibilitychange', shown);
  };
}
