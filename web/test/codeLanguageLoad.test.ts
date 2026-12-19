import { afterEach, describe, expect, it, vi } from 'vitest';
import * as languages from '../src/code/languages.ts';
import type { BoxEditorHandle } from '../src/editor/createBoxEditor.ts';
import { snackbar } from '../src/ui/snackbar.svelte.ts';
import { doc, editorWith } from './editorKit.ts';

const open: BoxEditorHandle[] = [];
afterEach(() => {
  for (const e of open.splice(0)) {
    e.view.dom.parentElement?.remove();
    e.destroy();
  }
  vi.restoreAllMocks();
  snackbar.dismiss();
});

describe('a language’s highlighting that can’t load', () => {
  it('says so, naming the language; the code shows as plain text', async () => {
    vi.spyOn(languages, 'loadedLanguage').mockReturnValue(null);
    vi.spyOn(languages, 'loadLanguage').mockRejectedValue(new TypeError('Failed to fetch dynamically imported module'));
    const made = editorWith(doc({ type: 'code_block', attrs: { language: 'python', languageSource: 'user', lineNumbers: null }, content: [{ type: 'text', text: 'print(1)' }] }));
    open.push(made.editor);
    await vi.waitFor(() => expect(snackbar.message).toBe('Couldn’t load Python highlighting. Reload the page to try again.'));
    expect(made.view.state.doc.firstChild!.attrs).toMatchObject({ language: 'python', languageSource: 'user' });
  });
});
