/**
 * Downloading a diagram: its draw.io file (`.drawio`, the XML as saved),
 * its preview (`.svg`, as stored), or a PNG at twice its size (`.png`,
 * drawn by the hidden editor). The file is named after the page.
 */

import type { Id } from '@daedalus/shared';
import { api } from '../lib/api.ts';
import { renderPng } from './render.ts';

export type DownloadFormat = 'drawio' | 'svg' | 'png';

/** A file name from a page title: what file systems refuse becomes a dash; "diagram" when nothing is left. */
export function fileBase(title: string): string {
  const base = title
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 120)
    .trim();
  return base || 'diagram';
}

async function blobOf(id: Id, format: DownloadFormat): Promise<Blob> {
  if (format === 'svg') {
    const response = await fetch(api.diagrams.previewUrl(id));
    if (!response.ok) throw new Error(`preview ${response.status}`);
    return new Blob([await response.text()], { type: 'image/svg+xml' });
  }
  const diagram = await api.diagrams.get(id);
  if (format === 'drawio') return new Blob([diagram.xml], { type: 'application/vnd.jgraph.mxfile' });
  return renderPng(diagram.xml);
}

/** Save the diagram as a file (the browser's download). */
export async function downloadDiagram(id: Id, format: DownloadFormat, title: string): Promise<void> {
  const blob = await blobOf(id, format);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${fileBase(title)}.${format}`;
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
