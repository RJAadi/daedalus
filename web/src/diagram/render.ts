/**
 * The hidden editor: draw.io in an iframe nobody sees, which turns a
 * dropped or pasted diagram (draw.io XML, a .drawio.svg's text, a
 * .drawio.png as a data URI) into the XML and SVG preview the app keeps
 * (`renderDiagram`), and draws a diagram as a PNG at twice its size
 * (`renderPng`). The editor loads the diagram, then exports it (an import
 * asks for the SVG, then the XML as it reads: the SVG export's copy is
 * deflated). One editor serves every request in turn and goes a
 * minute after the last one. It opens from /drawio/ like the visible
 * editor, and its messages are taken only from its own window on this origin.
 */

import { editorUrl } from './drawioUrl.ts';
import { createProtocol, type ExportFormat, type Protocol, type ProtocolAction } from './protocol.ts';

/** How long the hidden editor stays after its last request. */
const IDLE_MS = 60_000;
/** The longest one request may take, the editor's start included. */
const REQUEST_MS = 45_000;
/** How often the protocol's clock is checked. */
const TICK_MS = 250;

export class RenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RenderError';
  }
}

interface Hidden {
  protocol: Protocol;
  listen(fn: (action: ProtocolAction) => void): () => void;
  dispose(): void;
}

let current: Hidden | null = null;
let queue: Promise<unknown> = Promise.resolve();
let idleTimer: ReturnType<typeof setTimeout> | undefined;

function startHidden(): Hidden {
  const frame = document.createElement('iframe');
  frame.title = 'Diagram renderer';
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  // Laid out (draw.io measures its labels) but out of sight and out of reach
  Object.assign(frame.style, {
    position: 'fixed',
    left: '-10000px',
    top: '0',
    width: '1200px',
    height: '900px',
    border: '0',
    opacity: '0',
    pointerEvents: 'none',
  });
  const listeners = new Set<(action: ProtocolAction) => void>();
  const emit = (actions: ProtocolAction[]) => {
    for (const action of actions) for (const fn of [...listeners]) fn(action);
  };
  const protocol = createProtocol({
    post: (msg) => frame.contentWindow?.postMessage(JSON.stringify(msg), location.origin),
    now: () => Date.now(),
    autosave: false,
  });
  const onMessage = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow || event.origin !== location.origin) return;
    emit(protocol.onMessage(event.data));
  };
  const ticker = setInterval(() => emit(protocol.tick()), TICK_MS);
  addEventListener('message', onMessage);
  frame.src = editorUrl('light', { hidden: true });
  document.body.append(frame);

  const hidden: Hidden = {
    protocol,
    listen(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    dispose() {
      clearInterval(ticker);
      removeEventListener('message', onMessage);
      protocol.close();
      listeners.clear();
      frame.remove();
      if (current === hidden) current = null;
    },
  };
  return hidden;
}

type Exported = { data: string; xml: string };

/** Load `input` in the hidden editor and export it in each format, in turn; one request at a time. */
function exportFrom(input: string, formats: ExportFormat[], scale?: number): Promise<Exported[]> {
  const run = queue.then(
    () =>
      new Promise<Exported[]>((resolve, reject) => {
        clearTimeout(idleTimer);
        const hidden = (current ??= startHidden());
        const out: Exported[] = [];
        const next = () => hidden.protocol.exportAs(formats[out.length], scale ? { scale } : {});
        const finish = (error: Error | null) => {
          clearTimeout(limit);
          stop();
          idleTimer = setTimeout(() => current?.dispose(), IDLE_MS);
          if (error) {
            // An editor that failed or hung isn't used again
            hidden.dispose();
            reject(error);
          } else resolve(out);
        };
        const limit = setTimeout(() => finish(new RenderError('The diagram took too long to read.')), REQUEST_MS);
        const stop = hidden.listen((action) => {
          if (action.type === 'ready') next();
          else if (action.type === 'exported' && action.format === formats[out.length]) {
            out.push({ data: action.data, xml: action.xml });
            if (out.length === formats.length) finish(null);
            else next();
          } else if (action.type === 'failed') finish(new RenderError('The diagram editor didn’t load.'));
        });
        hidden.protocol.load(input);
      })
  );
  queue = run.catch(() => {});
  return run;
}

/** A diagram's XML (as it reads, not deflated) and SVG preview, made by draw.io from what came in. */
export async function renderDiagram(input: string): Promise<{ xml: string; svg: string }> {
  const [svg, file] = await exportFrom(input, ['svg', 'xml']);
  if (!file.xml || !svg.data.includes('<svg')) throw new RenderError('That isn’t a diagram draw.io can read.');
  return { xml: file.xml, svg: svg.data };
}

/** A diagram drawn as a PNG at twice its size. */
export async function renderPng(xml: string): Promise<Blob> {
  const [{ data }] = await exportFrom(xml, ['png'], 2);
  if (!data.startsWith('data:image/png;base64,')) throw new RenderError('The diagram couldn’t be drawn.');
  const bytes = Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: 'image/png' });
}
