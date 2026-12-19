import { describe, expect, it } from 'vitest';
import {
  createProtocol,
  DRAFT_DEBOUNCE_MS,
  DRAFT_MAX_WAIT_MS,
  INIT_TIMEOUT_MS,
  type ProtocolAction,
} from '../src/diagram/protocol.ts';

const XML = '<mxfile><diagram id="a" name="Page-1"><mxGraphModel><root><mxCell id="0"/></root></mxGraphModel></diagram></mxfile>';
const EDITED = XML.replace('Page-1', 'Edited');

/** draw.io's own SVG export, with the "viewer does not support" fallback link it ends with. */
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="10px" height="10px"><g><text>Gateway ü</text></g>' +
  '<switch><g requiredFeatures="http://www.w3.org/TR/SVG11/feature#Extensibility"/><a transform="translate(0,-5)" xlink:href="https://www.drawio.com/doc/faq/svg-export-text-problems" target="_blank">' +
  '<text text-anchor="middle" font-size="10px" x="50%" y="100%">Text is not SVG - cannot display</text></a></switch></svg>';

/** As draw.io sends an SVG: a base64 data URI of its UTF-8 bytes. */
const svgDataUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;

/** A protocol on a clock the test moves, with everything it posts to the editor. */
function harness(opts: { autosave?: boolean } = {}) {
  let t = 0;
  const posted: Record<string, unknown>[] = [];
  const protocol = createProtocol({ post: (msg) => posted.push(msg), now: () => t, autosave: opts.autosave ?? true });
  const all: ProtocolAction[] = [];
  const send = (msg: Record<string, unknown>) => {
    const actions = protocol.onMessage(JSON.stringify(msg));
    all.push(...actions);
    return actions;
  };
  const tick = () => {
    const actions = protocol.tick();
    all.push(...actions);
    return actions;
  };
  return {
    protocol,
    posted,
    all,
    send,
    tick,
    at: (ms: number) => {
      t = ms;
    },
    /** configure, init and load: the editor shows XML. */
    open(xml = XML) {
      protocol.load(xml);
      send({ event: 'configure' });
      send({ event: 'init' });
      send({ event: 'load', xml });
    },
  };
}

const types = (actions: ProtocolAction[]) => actions.map((a) => a.type);

describe('the draw.io protocol', () => {
  it('configure → init → load sequence', () => {
    const h = harness();
    h.protocol.load(XML);
    expect(h.send({ event: 'configure' })).toEqual([]);
    expect(h.posted).toEqual([{ action: 'configure', config: { compressXml: false } }]);
    expect(h.send({ event: 'init' })).toEqual([{ type: 'load' }]);
    expect(h.posted[1]).toEqual({ action: 'load', xml: XML, autosave: 1 });
    expect(h.send({ event: 'load', xml: XML })).toEqual([{ type: 'ready' }]);
    expect(h.protocol.state).toBe('ready');
    expect(h.protocol.modified).toBe(false);
  });

  it('init before the diagram is known: it is sent once it is', () => {
    const h = harness();
    h.send({ event: 'configure' });
    expect(h.send({ event: 'init' })).toEqual([]);
    expect(h.posted).toHaveLength(1);
    expect(h.protocol.load(XML)).toEqual([{ type: 'load' }]);
    expect(h.posted[1]).toEqual({ action: 'load', xml: XML, autosave: 1 });
  });

  it('ignores what isn’t the JSON protocol', () => {
    const h = harness();
    expect(h.protocol.onMessage('')).toEqual([]);
    expect(h.protocol.onMessage('ready')).toEqual([]);
    expect(h.protocol.onMessage('{not json')).toEqual([]);
    expect(h.protocol.onMessage({ event: 'init' })).toEqual([]);
    expect(h.posted).toEqual([]);
  });

  it('save → export → saved{xml,svg}', () => {
    const h = harness();
    h.open();
    h.send({ event: 'autosave', xml: EDITED });
    expect(h.protocol.modified).toBe(true);
    expect(h.send({ event: 'save', xml: EDITED, exit: false })).toEqual([{ type: 'export-svg' }]);
    const ask = h.posted.at(-1)!;
    expect(ask).toMatchObject({ action: 'export', format: 'svg' });

    const actions = h.send({ event: 'export', format: 'svg', data: svgDataUri(SVG), xml: EDITED, message: ask });
    expect(actions).toHaveLength(1);
    const saved = actions[0] as Extract<ProtocolAction, { type: 'saved' }>;
    expect(saved).toMatchObject({ type: 'saved', xml: EDITED, exit: false });
    // UTF-8 kept; the fallback link to drawio.com is gone, the drawing stays
    expect(saved.svg).toContain('<text>Gateway ü</text>');
    expect(saved.svg).not.toContain('drawio.com');
    expect(saved.svg).not.toContain('Text is not SVG');
    expect(saved.svg.endsWith('</svg>')).toBe(true);

    // Unsaved until the host says the write went through
    expect(h.protocol.modified).toBe(true);
    h.protocol.saved(saved.mark);
    expect(h.protocol.modified).toBe(false);
  });

  it('a save the host couldn’t write: the editor says the changes are unsaved, and they stay so', () => {
    const h = harness();
    h.open();
    h.send({ event: 'autosave', xml: EDITED });
    h.send({ event: 'save', xml: EDITED, exit: true });
    const [saved] = h.send({ event: 'export', format: 'svg', data: svgDataUri(SVG), xml: EDITED, message: h.posted.at(-1)! });
    expect(saved.type).toBe('saved');
    h.protocol.saveFailed();
    expect(h.posted.at(-1)).toEqual({ action: 'status', messageKey: 'unsavedChanges', modified: false });
    expect(h.protocol.modified).toBe(true);
  });

  it('Save & Exit says so; a newer save replaces one still exporting', () => {
    const h = harness();
    h.open();
    h.send({ event: 'save', xml: XML });
    const first = h.posted.at(-1)!;
    h.send({ event: 'save', xml: EDITED, exit: true });
    const second = h.posted.at(-1)!;
    expect(second).not.toEqual(first);
    // The first export's answer is late: dropped
    expect(h.send({ event: 'export', format: 'svg', data: svgDataUri(SVG), message: first })).toEqual([]);
    const [saved] = h.send({ event: 'export', format: 'svg', data: svgDataUri(SVG), message: second });
    expect(saved).toMatchObject({ type: 'saved', xml: EDITED, exit: true });
  });

  it('init timeout', () => {
    const h = harness();
    h.protocol.load(XML);
    h.send({ event: 'configure' });
    h.at(INIT_TIMEOUT_MS - 1);
    expect(h.tick()).toEqual([]);
    h.at(INIT_TIMEOUT_MS);
    expect(h.tick()).toEqual([{ type: 'failed' }]);
    expect(h.protocol.state).toBe('failed');
    // Once; and an init after it changes nothing
    expect(h.tick()).toEqual([]);
    expect(h.send({ event: 'init' })).toEqual([]);
    expect(h.posted.filter((m) => m.action === 'load')).toEqual([]);
  });

  it('no timeout once the editor is up', () => {
    const h = harness();
    h.open();
    h.at(INIT_TIMEOUT_MS * 3);
    expect(h.tick()).toEqual([]);
    expect(h.protocol.state).toBe('ready');
  });

  it('exit before save leaves the diagram untouched (no saved action)', () => {
    const h = harness();
    h.open();
    h.send({ event: 'autosave', xml: EDITED });
    expect(h.send({ event: 'exit', modified: false })).toEqual([{ type: 'exit', modified: true }]);
    // Closed (Discard): the draft waiting for its debounce never goes
    h.protocol.close();
    h.at(DRAFT_DEBOUNCE_MS * 2);
    expect(h.tick()).toEqual([]);
    expect(h.send({ event: 'export', format: 'svg', data: svgDataUri(SVG), message: { action: 'export', ref: 1 } })).toEqual([]);
    expect(types(h.all)).not.toContain('saved');
    expect(types(h.all)).not.toContain('export-svg');
    expect(h.posted.filter((m) => m.action === 'export')).toEqual([]);
  });

  it('exit with nothing changed is not modified; a restored draft is', () => {
    const clean = harness();
    clean.open();
    expect(clean.send({ event: 'exit', modified: false })).toEqual([{ type: 'exit', modified: false }]);

    const restored = harness();
    restored.protocol.load(EDITED, { modified: true });
    restored.send({ event: 'configure' });
    restored.send({ event: 'init' });
    expect(restored.send({ event: 'exit', modified: false })).toEqual([{ type: 'exit', modified: true }]);
  });

  it('exit while a save is being written, with nothing changed since: not a question, the host closes once it is written', () => {
    const h = harness();
    h.open();
    h.send({ event: 'autosave', xml: EDITED });
    h.send({ event: 'save', xml: EDITED });
    const [saved] = h.send({ event: 'export', format: 'svg', data: svgDataUri(SVG), message: h.posted.at(-1)! });
    expect(saved.type).toBe('saved');
    // The write is on its way: still modified, but nothing beyond it
    expect(h.protocol.modified).toBe(true);
    expect(h.protocol.unsaved).toBe(false);
    expect(h.send({ event: 'exit', modified: false })).toEqual([{ type: 'exit', modified: false, writing: true }]);

    // A change after that save: a question again
    h.send({ event: 'autosave', xml: XML });
    expect(h.protocol.unsaved).toBe(true);
    expect(h.send({ event: 'exit', modified: false })).toEqual([{ type: 'exit', modified: true }]);
  });

  it('a write that failed is unsaved again', () => {
    const h = harness();
    h.open();
    h.send({ event: 'autosave', xml: EDITED });
    h.send({ event: 'save', xml: EDITED });
    h.send({ event: 'export', format: 'svg', data: svgDataUri(SVG), message: h.posted.at(-1)! });
    h.protocol.saveFailed();
    expect(h.protocol.unsaved).toBe(true);
    expect(h.send({ event: 'exit', modified: false })).toEqual([{ type: 'exit', modified: true }]);
  });

  it('exit while a save is exporting finishes the save, then exits', () => {
    const h = harness();
    h.open();
    h.send({ event: 'autosave', xml: EDITED });
    h.send({ event: 'save', xml: EDITED });
    const ask = h.posted.at(-1)!;
    expect(h.send({ event: 'exit', modified: false })).toEqual([]);
    const [saved] = h.send({ event: 'export', format: 'svg', data: svgDataUri(SVG), message: ask });
    expect(saved).toMatchObject({ type: 'saved', xml: EDITED, exit: true });
  });

  it('autosave emits draft', () => {
    const h = harness();
    h.open();
    h.at(1000);
    expect(h.send({ event: 'autosave', xml: XML })).toEqual([]);
    // draw.io's own Exit is kept from asking: the app asks, with its own words
    expect(h.posted.at(-1)).toEqual({ action: 'status', modified: false });
    h.at(1500);
    h.send({ event: 'autosave', xml: EDITED });
    h.at(1500 + DRAFT_DEBOUNCE_MS - 1);
    expect(h.tick()).toEqual([]);
    h.at(1500 + DRAFT_DEBOUNCE_MS);
    expect(h.tick()).toEqual([{ type: 'draft', xml: EDITED }]);
    expect(h.tick()).toEqual([]);
  });

  it('a draft goes at least every 10 s while changes keep coming', () => {
    const h = harness();
    h.open();
    const drafts: ProtocolAction[] = [];
    for (let t = 0; t <= DRAFT_MAX_WAIT_MS; t += 1000) {
      h.at(t);
      h.send({ event: 'autosave', xml: `${XML}<!--${t}-->` });
      drafts.push(...h.tick());
    }
    expect(drafts).toEqual([{ type: 'draft', xml: `${XML}<!--${DRAFT_MAX_WAIT_MS}-->` }]);
  });

  it('a save takes the place of the draft waiting; flush sends one at once', () => {
    const h = harness();
    h.open();
    h.send({ event: 'autosave', xml: EDITED });
    h.send({ event: 'save', xml: EDITED });
    h.at(DRAFT_DEBOUNCE_MS);
    expect(h.tick()).toEqual([]);

    const k = harness();
    k.open();
    k.send({ event: 'autosave', xml: EDITED });
    expect(k.protocol.flush()).toEqual([{ type: 'draft', xml: EDITED }]);
    expect(k.protocol.flush()).toEqual([]);
  });

  it('the hidden editor: no autosave, and exports on request', () => {
    const h = harness({ autosave: false });
    h.protocol.load(XML);
    h.send({ event: 'configure' });
    h.send({ event: 'init' });
    expect(h.posted[1]).toEqual({ action: 'load', xml: XML, autosave: 0 });
    h.send({ event: 'load', xml: XML });
    h.protocol.exportAs('png', { scale: 2 });
    const ask = h.posted.at(-1)!;
    expect(ask).toMatchObject({ action: 'export', format: 'png', scale: 2 });
    const [out] = h.send({ event: 'export', format: 'png', data: 'data:image/png;base64,AAAA', xml: XML, message: ask });
    expect(out).toEqual({ type: 'exported', format: 'png', data: 'data:image/png;base64,AAAA', xml: XML });
  });

  it('the hidden editor: an XML export answers the file as it reads (an SVG export’s XML is deflated)', () => {
    const h = harness({ autosave: false });
    h.protocol.load(XML);
    h.send({ event: 'configure' });
    h.send({ event: 'init' });
    h.send({ event: 'load', xml: XML });
    h.protocol.exportAs('xml');
    const ask = h.posted.at(-1)!;
    expect(ask).toEqual({ action: 'export', format: 'xml', ref: expect.any(Number) });
    const [out] = h.send({ event: 'export', format: 'xml', xml: XML, message: ask });
    expect(out).toEqual({ type: 'exported', format: 'xml', data: '', xml: XML });
  });
});
