/**
 * The code offer: a paste of two lines or more into a box's text that
 * detection scores as code brings up "Looks like {Label}. Make it a code
 * block?", and taking it puts the clipboard's plain text, exactly, in a code
 * block where the paste went.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { undo } from 'prosemirror-history';
import type { BoxEditorHandle, BoxEditorOptions } from '../src/editor/createBoxEditor.ts';
import { snackbar } from '../src/ui/snackbar.svelte.ts';
import type { Detection } from '../src/types.ts';
import { paste } from './cmKit.ts';
import { code, doc, editorWith, json, p, select, services, type } from './editorKit.ts';

const open: BoxEditorHandle[] = [];
afterEach(() => {
  for (const e of open.splice(0)) {
    e.view.dom.parentElement?.remove();
    e.destroy();
  }
  snackbar.dismiss();
  vi.restoreAllMocks();
});

const SHELL: Detection = { id: 'shell', confidence: 1, by: 'rule' };
const PLAIN: Detection = { id: 'plain', confidence: 0, by: 'none' };

function boxWith(start: ReturnType<typeof doc>, found: Detection | Error = SHELL, extra: Partial<BoxEditorOptions> = {}) {
  const detect = vi.fn(async () => {
    if (found instanceof Error) throw found;
    return found;
  });
  const made = editorWith(start, { services: { ...services, detect }, ...extra });
  open.push(made.editor);
  return { ...made, detect };
}

const OFFER = 'Looks like Shell. Make it a code block?';

/** The offer, once detection has answered. */
async function offered() {
  await vi.waitFor(() => expect(snackbar.message).toBe(OFFER));
  expect(snackbar.current!.action!.label).toBe('Make code block');
  return () => {
    const action = snackbar.current!.action!;
    snackbar.dismiss();
    action.run();
  };
}

/** Detection has had its chance to answer (and any snackbar to come up). */
const settled = () => new Promise((r) => setTimeout(r, 0));

describe('the code offer', () => {
  it('a multi-line plain paste that looks like code is offered as a code block; taking it keeps the clipboard text exactly', async () => {
    const { view, detect } = boxWith(doc(p('Intro: '), p('after')));
    select(view, 8);
    const clip = 'kubectl get pods \\\r\n\t-n kube-system   \n\n  done  \n';
    paste(view.dom, { 'text/plain': clip });
    const take = await offered();
    expect(detect).toHaveBeenCalledWith(clip);
    // Nothing converts on its own
    expect(json(view)).toEqual(doc(p('Intro: kubectl get pods \\'), p('\t-n kube-system   '), p(), p('  done  '), p(), p('after')));

    take();
    expect(json(view)).toEqual(doc(p('Intro: '), code('kubectl get pods \\\n\t-n kube-system   \n\n  done  \n', 'shell', 'auto'), p('after')));
    // One undo puts the pasted text back
    undo(view.state, view.dispatch);
    expect(json(view)).toEqual(doc(p('Intro: kubectl get pods \\'), p('\t-n kube-system   '), p(), p('  done  '), p(), p('after')));
  });

  it('pasted into an empty box, the block is the box\'s content', async () => {
    const { view } = boxWith(doc(p()));
    select(view, 1);
    paste(view.dom, { 'text/plain': 'git fetch\ngit rebase origin/main' });
    (await offered())();
    expect(json(view)).toEqual(doc(code('git fetch\ngit rebase origin/main', 'shell', 'auto')));
  });

  it('an HTML paste (as VS Code copies) is offered too, and the block holds the plain text, not the HTML', async () => {
    const { view, detect } = boxWith(doc(p()));
    select(view, 1);
    const plain = 'docker ps -a\r\n\tdocker logs  web';
    const html = '<div><div><span style="color:#dcdcaa">docker</span>&nbsp;ps&nbsp;-a</div><div>&nbsp;&nbsp;&nbsp;&nbsp;docker logs web</div></div>';
    paste(view.dom, { 'text/html': html, 'text/plain': plain });
    const take = await offered();
    expect(detect).toHaveBeenCalledWith(plain);
    take();
    expect(json(view)).toEqual(doc(code('docker ps -a\n\tdocker logs  web', 'shell', 'auto')));
  });

  it('nothing is offered for one line, for text that isn\'t code, when detection fails, or for a paste into code', async () => {
    const one = boxWith(doc(p()));
    select(one.view, 1);
    paste(one.view.dom, { 'text/plain': 'kubectl get pods\n' });
    await settled();
    expect(one.detect).not.toHaveBeenCalled();

    const prose = boxWith(doc(p()), PLAIN);
    select(prose.view, 1);
    paste(prose.view.dom, { 'text/plain': 'Pool audience is the provider URL.\nRegion is eu-west-1.' });
    await vi.waitFor(() => expect(prose.detect).toHaveBeenCalled());
    await settled();

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = boxWith(doc(p()), new Error('no worker'));
    select(broken.view, 1);
    paste(broken.view.dom, { 'text/plain': 'git status\ngit log' });
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    await settled();

    expect(snackbar.message).toBeNull();
  });

  it('a paste that brings its own code block gets no offer; detection names the block instead', async () => {
    const { view, detect } = boxWith(doc(p()));
    select(view, 1);
    paste(view.dom, { 'text/html': '<p>Run:</p><pre>git status\ngit log</pre>', 'text/plain': 'Run:\ngit status\ngit log' });
    await vi.waitFor(() => expect(view.state.doc.child(1).attrs).toMatchObject({ language: 'shell', languageSource: 'auto' }));
    expect(detect).toHaveBeenCalledWith('git status\ngit log');
    expect(detect).not.toHaveBeenCalledWith('Run:\ngit status\ngit log');
    await settled();
    expect(snackbar.message).toBeNull();
  });

  it('an edit beside the pasted text keeps the offer; an edit in it, or undoing the paste, withdraws it', async () => {
    const { view } = boxWith(doc(p('Intro: '), p('after')));
    select(view, 8);
    paste(view.dom, { 'text/plain': 'helm list\nhelm status web' });
    const take = await offered();
    // Typing before and after the pasted text
    select(view, 1);
    type(view, 'Re: ');
    select(view, view.state.doc.content.size - 1);
    type(view, '!');
    take();
    expect(json(view)).toEqual(doc(p('Re: Intro: '), code('helm list\nhelm status web', 'shell', 'auto'), p('after!')));

    // An edit inside it
    const second = boxWith(doc(p()));
    select(second.view, 1);
    paste(second.view.dom, { 'text/plain': 'az login\naz account show' });
    await offered();
    select(second.view, 4);
    type(second.view, 'x');
    expect(snackbar.message).toBeNull();

    // Undoing the paste
    const third = boxWith(doc(p()));
    select(third.view, 1);
    paste(third.view.dom, { 'text/plain': 'aws sts get-caller-identity\naws s3 ls' });
    await offered();
    undo(third.view.state, third.view.dispatch);
    expect(snackbar.message).toBeNull();
    expect(json(third.view)).toEqual(doc(p()));
  });

  it('a newer paste replaces the offer; a closed box takes its offer down', async () => {
    const { view, editor } = boxWith(doc(p()));
    select(view, 1);
    paste(view.dom, { 'text/plain': 'git add .\ngit commit' });
    await offered();
    select(view, view.state.doc.content.size - 1);
    paste(view.dom, { 'text/plain': 'one line only' });
    expect(snackbar.message).toBeNull();

    paste(view.dom, { 'text/plain': 'docker build .\ndocker push' });
    await offered();
    open.splice(open.indexOf(editor), 1);
    editor.destroy();
    expect(snackbar.message).toBeNull();
  });
});
