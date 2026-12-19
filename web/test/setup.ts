/**
 * What jsdom leaves out and the code editor needs: CodeMirror measures text
 * through ranges, and jsdom lays nothing out, so ranges measure as empty.
 */

const range = Range.prototype as unknown as Record<string, unknown>;
const empty = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) });
if (typeof range.getClientRects !== 'function') range.getClientRects = () => [];
if (typeof range.getBoundingClientRect !== 'function') range.getBoundingClientRect = empty;
