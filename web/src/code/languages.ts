/**
 * Each code block language as CodeMirror highlights it, loaded the first time
 * a block needs it (each is a chunk of its own, so a page without code loads
 * none). Shell, PowerShell and Dockerfile are stream modes from
 * `@codemirror/legacy-modes`, Terraform is `codemirror-lang-hcl`, and XML
 * uses the XML mode unless the content looks like HTML, which gets the HTML
 * mode. Plain text has no language.
 *
 * None of them may change what is typed or pasted: tags don't close
 * themselves, and Markdown's list-continuing keys and URL-as-link paste are
 * left out.
 */

import { StreamLanguage, type StreamParser } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { LANGUAGES, type LanguageId } from '@daedalus/shared';

/** What is loaded: a language id, or `html` for XML that looks like HTML. */
type Key = LanguageId | 'html';

const stream = (parser: StreamParser<unknown>) => StreamLanguage.define(parser);

const LOADERS: Record<Key, () => Promise<Extension>> = {
  shell: async () => stream((await import('@codemirror/legacy-modes/mode/shell')).shell),
  powershell: async () => stream((await import('@codemirror/legacy-modes/mode/powershell')).powerShell),
  dockerfile: async () => stream((await import('@codemirror/legacy-modes/mode/dockerfile')).dockerFile),
  json: async () => (await import('@codemirror/lang-json')).json(),
  yaml: async () => (await import('@codemirror/lang-yaml')).yaml(),
  python: async () => (await import('@codemirror/lang-python')).python(),
  javascript: async () => (await import('@codemirror/lang-javascript')).javascript(),
  typescript: async () => (await import('@codemirror/lang-javascript')).javascript({ typescript: true }),
  go: async () => (await import('@codemirror/lang-go')).go(),
  sql: async () => (await import('@codemirror/lang-sql')).sql(),
  hcl: async () => (await import('codemirror-lang-hcl')).hcl(),
  xml: async () => (await import('@codemirror/lang-xml')).xml({ autoCloseTags: false }),
  html: async () => (await import('@codemirror/lang-html')).html({ autoCloseTags: false }),
  markdown: async () => {
    const [{ markdown }, { html }] = await Promise.all([import('@codemirror/lang-markdown'), import('@codemirror/lang-html')]);
    // No list-continuing keys, no closing of inline HTML, no tag completion, no URL pasted as a link
    return markdown({
      addKeymap: false,
      completeHTMLTags: false,
      pasteURLAsLink: false,
      htmlTagLanguage: html({ autoCloseTags: false, matchClosingTags: false }),
    });
  },
  plain: async () => [],
};

const loaded = new Map<Key, Extension>();
const loading = new Map<Key, Promise<Extension>>();

/** A document (or fragment) of HTML rather than XML: a doctype, or one of HTML's own elements. */
export function looksLikeHtml(text: string): boolean {
  const head = text.slice(0, 2000);
  if (/^\s*<\?xml/i.test(head)) return false;
  return /<!doctype\s+html|<(html|head|body|div|span|p|a|ul|ol|li|table|tr|td|script|style|link|meta|img|br|h[1-6]|form|input|button|section|nav|main|header|footer)[\s>/]/i.test(head);
}

function keyOf(id: LanguageId, sample?: string): Key {
  return id === 'xml' && sample !== undefined && looksLikeHtml(sample) ? 'html' : id;
}

/** The language's highlighting, loaded on first use (`sample`, the block's text, picks HTML over XML). */
export function loadLanguage(id: LanguageId, sample?: string): Promise<Extension> {
  const key = keyOf(id, sample);
  const ready = loaded.get(key);
  if (ready) return Promise.resolve(ready);
  let pending = loading.get(key);
  if (!pending) {
    pending = (LOADERS[key] ?? LOADERS.plain)().then(
      (ext) => {
        loaded.set(key, ext);
        loading.delete(key);
        return ext;
      },
      (err: unknown) => {
        // Not loaded (offline mid-deploy, say): the block stays plain, and the next try asks again (a browser that
        // keeps the failed module answers with the same failure until the page loads again)
        loading.delete(key);
        throw err;
      }
    );
    loading.set(key, pending);
  }
  return pending;
}

/** The language when it is already loaded, so a block can start highlighted; null until then. */
export function loadedLanguage(id: LanguageId, sample?: string): Extension | null {
  return loaded.get(keyOf(id, sample)) ?? null;
}

/** The name a language goes by in the header and its menu. */
export function languageLabel(id: LanguageId): string {
  return LANGUAGES.find((l) => l.id === id)?.label ?? 'Plain text';
}

/** Whether a search in the language menu finds this language: by its name, its id or another name for it. */
export function languageMatches(id: LanguageId, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const lang = LANGUAGES.find((l) => l.id === id);
  if (!lang) return false;
  return [lang.label, lang.id, ...lang.aliases].some((name) => name.toLowerCase().includes(q));
}
