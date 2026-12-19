import { afterEach, describe, expect, it, vi } from 'vitest';
import { CODE_CORPUS } from '../../shared/test/fixtures/code-corpus.ts';
import { codeHtml, COPY_FONT, copyCode } from '../src/code/copy.ts';

/** A copy event's clipboard, recording what is put on it. */
function recordingClipboard() {
  const data = new Map<string, string>();
  return { data, clipboardData: { setData: (type: string, value: string) => data.set(type, value), getData: (type: string) => data.get(type) ?? '' } };
}

/** `document.execCommand('copy')` as a browser runs it: a copy event, then whether it copied. */
function execCopyFiring(record: ReturnType<typeof recordingClipboard>, result = true) {
  const event = new Event('copy', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: record.clipboardData });
  const exec = vi.fn((command: string) => {
    if (command === 'copy') document.body.dispatchEvent(event);
    return result;
  });
  Object.defineProperty(document, 'execCommand', { value: exec, configurable: true });
  return { exec, event };
}

/** A blob's text (jsdom's Blob has no text()). */
const blobText = (blob: Blob) =>
  new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.readAsText(blob);
  });

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'execCommand');
});

describe('codeHtml', () => {
  it('escapes <, >, & and keeps whitespace', () => {
    const text = '\tif (a < b && c > d) {\n    x = "&amp;";  \n}\n\n';
    expect(codeHtml(text, 'Mono')).toBe(
      '<pre style="font-family:Mono;white-space:pre;margin:0"><code>\tif (a &lt; b &amp;&amp; c &gt; d) {\n    x = "&amp;amp;";  \n}\n\n</code></pre>'
    );
    // Read back as HTML, it is the text exactly, for every corpus entry
    for (const code of CODE_CORPUS) {
      const parsed = new DOMParser().parseFromString(codeHtml(code, COPY_FONT), 'text/html');
      expect(parsed.querySelector('pre > code')!.textContent).toBe(code);
    }
  });

  it('a font family with quotes stays inside the style attribute; no colours', () => {
    const html = codeHtml('x', `'Google Sans Code', "Cascadia Mono", monospace`);
    const pre = new DOMParser().parseFromString(html, 'text/html').querySelector('pre')!;
    expect(pre.getAttributeNames()).toEqual(['style']);
    expect(pre.style.fontFamily).toBe(`"Google Sans Code", "Cascadia Mono", monospace`);
    expect(pre.style.whiteSpace).toBe('pre');
    expect(html).not.toMatch(/color/);
  });
});

describe('copyCode', () => {
  it('uses the Clipboard API with text/plain and text/html when it is there', async () => {
    const written: Array<Record<string, Blob>> = [];
    vi.stubGlobal(
      'ClipboardItem',
      class {
        constructor(readonly items: Record<string, Blob>) {
          written.push(items);
        }
      }
    );
    const write = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { write } });
    const text = CODE_CORPUS[1];
    expect(await copyCode(text)).toBe('clipboard-api');
    expect(write).toHaveBeenCalledTimes(1);
    expect(Object.keys(written[0])).toEqual(['text/plain', 'text/html']);
    expect(await blobText(written[0]['text/plain'])).toBe(text);
    expect(await blobText(written[0]['text/html'])).toBe(codeHtml(text, COPY_FONT));
  });

  it('uses exec-command when navigator.clipboard is absent', async () => {
    vi.stubGlobal('navigator', {});
    const record = recordingClipboard();
    const { exec, event } = execCopyFiring(record);
    const text = CODE_CORPUS[2];
    expect(await copyCode(text)).toBe('exec-command');
    expect(exec).toHaveBeenCalledWith('copy');
    expect(record.data.get('text/plain')).toBe(text);
    expect(record.data.get('text/html')).toBe(codeHtml(text, COPY_FONT));
    // What was on the page stays out of it: the event's default copy is cancelled
    expect(event.defaultPrevented).toBe(true);
  });

  it('falls back to the copy command when the Clipboard API refuses', async () => {
    vi.stubGlobal('ClipboardItem', class {});
    vi.stubGlobal('navigator', { clipboard: { write: async () => Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError')) } });
    const record = recordingClipboard();
    execCopyFiring(record);
    expect(await copyCode('\t')).toBe('exec-command');
    expect(record.data.get('text/plain')).toBe('\t');
  });

  it('listens for one copy only, and rejects when nothing copied', async () => {
    vi.stubGlobal('navigator', {});
    const record = recordingClipboard();
    execCopyFiring(record, false);
    await expect(copyCode('echo hi')).rejects.toThrow();
    // A later copy (Ctrl+C on the page) is the page's own
    const later = recordingClipboard();
    const event = new Event('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: later.clipboardData });
    document.body.dispatchEvent(event);
    expect(later.data.size).toBe(0);
    expect(event.defaultPrevented).toBe(false);
  });
});
