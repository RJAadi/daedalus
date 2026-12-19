/**
 * Copying a code block: two clipboard formats, so the code pastes as code
 * wherever it goes.
 *
 * - `text/plain`: the block's text, exactly.
 * - `text/html`: the same text in a `<pre><code>` set in a monospace font,
 *   so rich targets (Teams, Outlook, OneNote) keep it preformatted. It
 *   carries no token colours.
 *
 * The Clipboard API writes both when the page may use it. Where it is
 * missing (a page served over plain HTTP from another machine has none) or
 * refuses, the copy command does it instead, with a listener for that one
 * copy event that puts both formats on it.
 */

/** The copied HTML's font: the app's code font where it is installed, else common monospace fonts. */
export const COPY_FONT = "'Google Sans Code', 'Cascadia Mono', Consolas, Menlo, 'Courier New', monospace";

const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Code as HTML: a `<pre><code>` in `fontFamily`, whitespace kept. */
export function codeHtml(text: string, fontFamily: string): string {
  const font = escapeText(fontFamily).replace(/"/g, '&quot;');
  return `<pre style="font-family:${font};white-space:pre;margin:0"><code>${escapeText(text)}</code></pre>`;
}

/** The copy command, with both formats put on its copy event; whether it copied. */
function copyCommand(text: string, html: string): boolean {
  if (typeof document.execCommand !== 'function') return false;
  let set = false;
  const onCopy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.clipboardData.setData('text/plain', text);
    event.clipboardData.setData('text/html', html);
    event.preventDefault();
    set = true;
  };
  document.addEventListener('copy', onCopy, { capture: true, once: true });
  try {
    return document.execCommand('copy') && set;
  } finally {
    document.removeEventListener('copy', onCopy, { capture: true });
  }
}

/** Put code on the clipboard as plain text and HTML; how it got there. Rejects when neither way copied. */
export async function copyCode(text: string): Promise<'clipboard-api' | 'exec-command'> {
  const html = codeHtml(text, COPY_FONT);
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
  if (clipboard?.write && typeof ClipboardItem !== 'undefined') {
    try {
      await clipboard.write([
        new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) }),
      ]);
      return 'clipboard-api';
    } catch {
      // Not allowed here (no permission, a browser that limits it): the copy command below
    }
  }
  if (copyCommand(text, html)) return 'exec-command';
  throw new Error('The browser did not copy');
}
