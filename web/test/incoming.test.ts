import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Slice } from 'prosemirror-model';
import { NodeSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { Asset, DocJSON } from '@daedalus/shared';
import { EMPTY_DOC, type BoxEditorHandle } from '../src/editor/createBoxEditor.ts';
import { incomingOf, incomingWaits, insertFiles, nodesFor } from '../src/editor/incoming.ts';
import { UploadFailed, type UploadedImage } from '../src/image/upload.ts';
import { INSERTERS, type InsertContext, type InsertTarget } from '../src/page/PageView.svelte';
import { caretAtEnd, doc, editorWith, json, p, select, services } from './editorKit.ts';

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', 'diagrams', name));
const png = (name = 'shot.png') => new File([new Uint8Array(fixture('plain.png'))], name, { type: 'image/png' });
const drawioPng = () => new File([new Uint8Array(fixture('fixture.drawio.png'))], 'network.drawio.png', { type: 'image/png' });

const asset = (id: string): Asset => ({ id, sha256: id.padEnd(64, '0'), mime: 'image/png', size: 1, filename: 'shot.png', createdAt: '2026-12-19T10:00:00.000Z' });
const image = (assetId: string, displayWidth: number | null = null) => ({ type: 'image', attrs: { assetId, displayWidth, alt: '' } });
const uploaded = (id: string, displayWidth: number | null = null): UploadedImage => ({ asset: asset(id), displayWidth });

/** An upload that answers when told to. */
function deferredUpload() {
  const calls: { file: File; resolve: (a: Asset, displayWidth?: number | null) => void; reject: (e: unknown) => void }[] = [];
  const uploadImage = vi.fn(
    (file: File) =>
      new Promise<UploadedImage>((resolve, reject) => {
        calls.push({ file, resolve: (a, displayWidth = null) => resolve({ asset: a, displayWidth }), reject });
      })
  );
  return { uploadImage, calls };
}

/** A paste of files (and the clipboard's text) as the editor hears it (jsdom has no ClipboardEvent or DataTransfer). */
function pasteFiles(view: EditorView, files: File[], text = '', html = ''): boolean {
  const clipboardData = { files, getData: (type: string) => (type === 'text/plain' ? text : type === 'text/html' ? html : '') };
  const event = Object.assign(new Event('paste', { cancelable: true }), { clipboardData }) as unknown as ClipboardEvent;
  return !!view.someProp('handlePaste', (f) => f(view, event, Slice.empty));
}

/** Until what is awaited has gone in (or not). */
const settle = (view: EditorView) => vi.waitFor(() => expect(incomingWaits(view.state)).toBe(false));

const types = (d: DocJSON) => (d.content ?? []).map((n) => (n as { type: string }).type);

afterEach(() => {
  document.body.innerHTML = '';
});

describe('what came in', () => {
  it('a plain PNG is an image; a .drawio.png is a diagram (sniffed first)', async () => {
    const items = await incomingOf({ files: [png(), drawioPng()] });
    expect(items.map((i) => i.kind)).toEqual(['image', 'diagram']);
  });

  it('a paste with text beside a picture of it is the text (as a spreadsheet copies its cells); a diagram among the files still counts', async () => {
    const cells = { text: 'Name\tCount\nalpha\t3', html: '<table><tr><td>Name</td><td>Count</td></tr><tr><td>alpha</td><td>3</td></tr></table>' };
    expect(await incomingOf({ files: [png()], ...cells })).toEqual([]);
    expect((await incomingOf({ files: [png(), drawioPng()], ...cells })).map((i) => i.kind)).toEqual(['diagram']);
  });

  it('a browser’s Copy image (just the <img>, its address as text) and a screenshot (the picture alone) are the picture', async () => {
    const copied = { text: 'https://example.com/shot.png', html: '<meta charset="utf-8"><img src="https://example.com/shot.png" alt="">' };
    expect((await incomingOf({ files: [png()], ...copied })).map((i) => i.kind)).toEqual(['image']);
    expect((await incomingOf({ files: [png()] })).map((i) => i.kind)).toEqual(['image']);
  });

  it('the nodes for what came, in order, at the width each goes in at; an image that wasn’t uploaded is left out', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const nodes = await nodesFor(
      [{ kind: 'image', file: png('a.png') }, { kind: 'image', file: png('b.png') }, { kind: 'image', file: png('retina.png') }, { kind: 'diagram', source: '<mxfile/>' }],
      {
        uploadImage: async (file) =>
          file.name === 'a.png' ? Promise.reject(new UploadFailed('failed')) : file.name === 'retina.png' ? uploaded('A3', 1512) : uploaded('A2'),
        importDiagram: async () => 'D1',
      }
    );
    expect(nodes.map((n) => n.toJSON())).toEqual([image('A2'), image('A3', 1512), { type: 'diagram', attrs: { diagramId: 'D1', displayWidth: null } }]);
    // A refusal has told the user already: nothing more in the console
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('anything else that goes wrong making one is left out too, and said in the console (not swallowed)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const unreadable = new DOMException('The file could not be read', 'NotReadableError');
    const nodes = await nodesFor([{ kind: 'image', file: png('a.png') }, { kind: 'image', file: png('b.png') }, { kind: 'diagram', source: '<mxfile/>' }], {
      uploadImage: async (file) => (file.name === 'a.png' ? Promise.reject(unreadable) : uploaded('A2')),
      importDiagram: async () => Promise.reject(new TypeError('broken')),
    });
    expect(nodes.map((n) => n.toJSON())).toEqual([image('A2')]);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls.map((c) => c[1])).toEqual([unreadable, expect.any(TypeError)]);
    warn.mockRestore();
  });
});

describe('an image pasted into a box', () => {
  it('goes in at the caret once it is uploaded, and only then', async () => {
    const { uploadImage, calls } = deferredUpload();
    const { editor, view } = editorWith(doc(p('Hello')), { services: { ...services, uploadImage } });
    select(view, 6);
    expect(pasteFiles(view, [png()])).toBe(true);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(json(view)).toEqual(doc(p('Hello')));
    expect(incomingWaits(view.state)).toBe(true);

    calls[0].resolve(asset('A1'));
    await settle(view);
    expect(json(view)).toEqual(doc(p('Hello'), image('A1')));
    editor.destroy();
  });

  it('over selected text: the text stays until the image is here, and a failed upload leaves it as it was', async () => {
    const { uploadImage, calls } = deferredUpload();
    const { editor, view } = editorWith(doc(p('Keep this')), { services: { ...services, uploadImage } });
    select(view, 6, 10);
    pasteFiles(view, [png()]);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].reject(new UploadFailed('failed'));
    await settle(view);
    expect(json(view)).toEqual(doc(p('Keep this')));

    // Pasted again and uploaded: it takes the selected text's place
    select(view, 6, 10);
    pasteFiles(view, [png()]);
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1].resolve(asset('A1'));
    await settle(view);
    expect(json(view)).toEqual(doc(p('Keep '), image('A1')));
    editor.destroy();
  });

  it('typing over the selected text meanwhile keeps what was typed; the image goes in where the text began', async () => {
    const { uploadImage, calls } = deferredUpload();
    const { editor, view } = editorWith(doc(p('Keep this')), { services: { ...services, uploadImage } });
    select(view, 6, 10);
    pasteFiles(view, [png()]);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    view.dispatch(view.state.tr.insertText('that', 6, 10));
    calls[0].resolve(asset('A1'));
    await settle(view);
    expect(view.state.doc.textContent).toBe('Keep that');
    expect(types(json(view) as DocJSON)).toContain('image');
    editor.destroy();
  });

  it('with an image selected, never over it: the new one goes after it', async () => {
    const { uploadImage, calls } = deferredUpload();
    const { editor, view } = editorWith(doc(p('Above'), image('OLD'), p('Below')), { services: { ...services, uploadImage } });
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 7)));
    pasteFiles(view, [png()]);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].resolve(asset('NEW'));
    await settle(view);
    expect(json(view)).toEqual(doc(p('Above'), image('OLD'), image('NEW'), p('Below')));
    editor.destroy();
  });

  it('the insert bar’s file goes in as a paste would, after a selected image', async () => {
    const { uploadImage, calls } = deferredUpload();
    const { editor, view } = editorWith(doc(image('OLD')), { services: { ...services, uploadImage } });
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 0)));
    expect(insertFiles(view, [png()])).toBe(true);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].resolve(asset('NEW'));
    await settle(view);
    expect(json(view)).toEqual(doc(image('OLD'), image('NEW')));
    editor.destroy();
  });

  it('a new box waiting for its image isn’t empty; left meanwhile and the upload failed, it says it was left empty', async () => {
    const { uploadImage, calls } = deferredUpload();
    const heard: [boolean, boolean][] = [];
    const { editor, view } = editorWith(EMPTY_DOC, {
      services: { ...services, uploadImage },
      onFocus: (focused) => heard.push([focused, editor.isEmpty()]),
    });
    view.dom.dispatchEvent(new FocusEvent('focusin'));
    pasteFiles(view, [png()]);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    // The box loses focus while the image uploads: not empty, so the page keeps it
    view.dom.dispatchEvent(new FocusEvent('focusout'));
    expect(heard).toEqual([
      [true, true],
      [false, false],
    ]);
    calls[0].reject(new UploadFailed('failed'));
    await settle(view);
    expect(heard.at(-1)).toEqual([false, true]);
    expect(heard).toHaveLength(3);
    editor.destroy();
  });

  it('left while it uploads, the image still lands in the box', async () => {
    const { uploadImage, calls } = deferredUpload();
    const heard: boolean[] = [];
    const { editor, view } = editorWith(EMPTY_DOC, { services: { ...services, uploadImage }, onFocus: (focused) => heard.push(focused) });
    view.dom.dispatchEvent(new FocusEvent('focusin'));
    pasteFiles(view, [png()]);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    view.dom.dispatchEvent(new FocusEvent('focusout'));
    calls[0].resolve(asset('A1'));
    await settle(view);
    // The empty line it was pasted on is the image now
    expect(json(view)).toEqual(doc(image('A1')));
    expect(heard).toEqual([true, false]);
    editor.destroy();
  });

  it('a box closed while its image uploads gets nothing, and nothing fails', async () => {
    const { uploadImage, calls } = deferredUpload();
    const { editor, view } = editorWith(doc(p('Hello')), { services: { ...services, uploadImage } });
    pasteFiles(view, [png()]);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    editor.destroy();
    calls[0].resolve(asset('A1'));
    await new Promise((r) => setTimeout(r, 10));
    expect(view.isDestroyed).toBe(true);
  });
});

describe('the insert bar’s Image, while the system’s picker is open', () => {
  /** The picker the inserter opened (the hidden file input). */
  const picker = () => {
    const input = document.querySelector<HTMLInputElement>('input[type=file]');
    if (!input) throw new Error('no picker open');
    return input;
  };
  const choose = (file: File) => {
    const input = picker();
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change'));
  };
  /** The window losing focus to the picker: the box hears a focusout to nowhere. */
  const windowBlur = (view: EditorView) => view.dom.dispatchEvent(new FocusEvent('focusout', { relatedTarget: null }));

  /** The insert bar's press, into this box: what the inserter is given. */
  function press(editor: BoxEditorHandle, uploadImage: InsertContext['services']['uploadImage']) {
    const target: InsertTarget = { kind: 'box', id: 'B1', editor };
    const later = vi.fn((): InsertTarget => target);
    INSERTERS.image!(target, { services: { ...services, uploadImage }, later, draftTarget: { kind: 'box', boxId: 'B1', pos: 0 } });
    return { later };
  }

  it('an empty new box with the caret in it stays while the picker is open, and the image lands in it', async () => {
    const { uploadImage, calls } = deferredUpload();
    const heard: [boolean, boolean][] = [];
    const { editor, view } = editorWith(EMPTY_DOC, { services: { ...services, uploadImage }, onFocus: (focused) => heard.push([focused, editor.isEmpty()]) });
    view.dom.dispatchEvent(new FocusEvent('focusin'));
    const { later } = press(editor, uploadImage);
    windowBlur(view);
    // Left, but not empty: the page keeps it
    expect(heard).toEqual([
      [true, true],
      [false, false],
    ]);
    choose(png('picked.png'));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].resolve(asset('A1'));
    await settle(view);
    expect(json(view)).toEqual(doc(image('A1')));
    // Into the box it was pressed for, not one made elsewhere
    expect(later).not.toHaveBeenCalled();
    expect(heard).toHaveLength(2);
    editor.destroy();
  });

  it('a box typed in keeps its caret while the picker is open: the image goes where the caret was', async () => {
    const { uploadImage, calls } = deferredUpload();
    const heard: [boolean, boolean][] = [];
    const { editor, view } = editorWith(doc(p('Before'), p('After')), {
      services: { ...services, uploadImage },
      onFocus: (focused) => heard.push([focused, editor.isEmpty()]),
    });
    view.dom.dispatchEvent(new FocusEvent('focusin'));
    select(view, 7);
    press(editor, uploadImage);
    windowBlur(view);
    expect(heard.at(-1)).toEqual([false, false]);
    // The selection moving meanwhile (the window's focus coming back) doesn't move where it goes
    caretAtEnd(view);
    choose(png('picked.png'));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].resolve(asset('A1'));
    await settle(view);
    expect(json(view)).toEqual(doc(p('Before'), image('A1'), p('After')));
    editor.destroy();
  });

  it('the pick cancelled, an empty box left meanwhile is told it was left empty (as any blur)', async () => {
    const { uploadImage, calls } = deferredUpload();
    const heard: [boolean, boolean][] = [];
    const { editor, view } = editorWith(EMPTY_DOC, { services: { ...services, uploadImage }, onFocus: (focused) => heard.push([focused, editor.isEmpty()]) });
    view.dom.dispatchEvent(new FocusEvent('focusin'));
    press(editor, uploadImage);
    windowBlur(view);
    picker().dispatchEvent(new Event('cancel'));
    await settle(view);
    expect(heard).toEqual([
      [true, true],
      [false, false],
      [false, true],
    ]);
    expect(calls).toHaveLength(0);
    expect(document.querySelector('input[type=file]')).toBeNull();
    editor.destroy();
  });

  it('the pick cancelled with the focus back in the box: nothing happens, the box is as it was', async () => {
    const { uploadImage } = deferredUpload();
    const heard: [boolean, boolean][] = [];
    const { editor, view } = editorWith(EMPTY_DOC, { services: { ...services, uploadImage }, onFocus: (focused) => heard.push([focused, editor.isEmpty()]) });
    view.dom.dispatchEvent(new FocusEvent('focusin'));
    press(editor, uploadImage);
    windowBlur(view);
    view.dom.dispatchEvent(new FocusEvent('focusin'));
    picker().dispatchEvent(new Event('cancel'));
    await settle(view);
    expect(heard).toEqual([
      [true, true],
      [false, false],
      [true, false],
    ]);
    expect(json(view)).toEqual(EMPTY_DOC);
    editor.destroy();
  });
});
