/**
 * The draw.io trim (scripts/fetch-drawio.mjs): the files the embedded editor
 * never loads are left out, the editor and the libraries it loads on demand
 * stay, and the folder the server serves is trimmed by the current list.
 */

import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { isTrimmed, TRIM, TRIM_MARK } from '../../scripts/fetch-drawio.mjs';
import { DRAWIO_VENDOR_DIR } from '../src/http/static.ts';

describe('draw.io trim', () => {
  it('leaves out source maps, sources the bundles replace, and other hosts’ pages and bundles', () => {
    const out = [
      'service-worker.js.map',
      'js/some/bundle.min.js.map',
      'js/diagramly/App.js',
      'js/diagramly/sidebar/Sidebar-AWS.js',
      'js/grapheditor/Graph.js',
      'mxgraph/src/mxClient.js',
      'mxgraph/mxClient.js',
      'connect/common/js/mxReader.js',
      'js/integrate.min.js',
      'teams.html',
      'onedrive3.html',
      'js/onedrive/OneDrive.js',
      'monday-app-association.json',
      'js/viewer.min.js',
      'js/viewer-static.min.js',
      'embed2.js',
      'js/embed.dev.js',
      'service-worker.js',
      'workbox-05b6c01b.js',
      'clear.html',
      'js/clear.js',
    ];
    for (const path of out) expect(isTrimmed(path), path).toBe(true);
  });

  it('keeps the editor and every library it loads on demand', () => {
    const kept = [
      'index.html',
      'favicon.ico',
      'open.html',
      'js/bootstrap.js',
      'js/main.js',
      'js/PreConfig.js',
      'js/PostConfig.js',
      'js/app.min.js',
      'js/extensions.min.js',
      'js/stencils.min.js',
      'js/shapes-14-6-5.min.js',
      'js/orgchart.min.js',
      'js/math-print.js',
      'js/mermaid/drawio-mermaid.min.js',
      'js/plantuml/drawio-plantuml.min.js',
      'js/elk/drawio-elk.min.js',
      'js/gliffy/drawio-gliffy.min.js',
      'js/libavoid-js/LICENSE',
      'math4/es5/drawio-mathjax.min.js',
      'mxgraph/css/common.css',
      'mxgraph/images/warning.png',
      'resources/dia.txt',
      'resources/dia_de.txt',
      'styles/grapheditor.css',
      'images/manifest.json',
      'img/lib/clip_art/computers/Monitor_128x128.png',
      'shapes/LICENSE',
      'stencils/LICENSE',
      'templates/index.xml',
      'templates/LICENSE',
    ];
    for (const path of kept) expect(isTrimmed(path), path).toBe(false);
  });

  it('the folder the server serves holds none of them, and records the list it was trimmed by', () => {
    const files = readdirSync(DRAWIO_VENDOR_DIR, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(DRAWIO_VENDOR_DIR, join(entry.parentPath, entry.name)).split(sep).join('/'));
    const mark = JSON.parse(readFileSync(join(DRAWIO_VENDOR_DIR, TRIM_MARK), 'utf8')) as { trim: string[] };
    expect(mark.trim, 'trimmed by an older list: run `npm run fetch:drawio`').toEqual(TRIM);
    expect(files.filter(isTrimmed)).toEqual([]);
    expect(files).toContain('index.html');
  });
});
