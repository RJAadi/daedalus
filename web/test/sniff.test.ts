import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isDiagramText, readDiagramFile, sniffDiagramFile } from '../src/diagram/sniff.ts';

/** The fixtures were exported by the pinned draw.io editor itself (formats xml, xmlsvg, xmlpng and png). */
const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', 'diagrams', name));

const file = (bytes: Uint8Array | string, name: string, type = '') => new File([typeof bytes === 'string' ? bytes : new Uint8Array(bytes)], name, { type });

describe('sniffDiagramFile', () => {
  it('a .drawio file', async () => {
    expect(await sniffDiagramFile(file(fixture('fixture.drawio'), 'network.drawio'))).toBe('xml');
  });

  it('a .drawio.svg file (the diagram in its content attribute)', async () => {
    expect(await sniffDiagramFile(file(fixture('fixture.drawio.svg'), 'network.drawio.svg', 'image/svg+xml'))).toBe('svg');
  });

  it('a .drawio.svg file as draw.io saves it: XML declaration, its comment and the SVG DOCTYPE first', async () => {
    const saved = fixture('saved.drawio.svg');
    expect(saved.toString('utf8')).toMatch(/^<\?xml [^>]*\?>\n<!--[^>]*-->\n<!DOCTYPE svg PUBLIC [^>]*>\n<svg /);
    expect(await sniffDiagramFile(file(saved, 'network.drawio.svg', 'image/svg+xml'))).toBe('svg');
    expect(await sniffDiagramFile(file(saved, 'network.svg', 'image/svg+xml'))).toBe('svg');
  });

  it('a .drawio.png file (the diagram in an mxfile text chunk)', async () => {
    expect(await sniffDiagramFile(file(fixture('fixture.drawio.png'), 'network.drawio.png', 'image/png'))).toBe('png');
  });

  it('a plain PNG is not a diagram', async () => {
    expect(await sniffDiagramFile(file(fixture('plain.png'), 'screenshot.png', 'image/png'))).toBeNull();
  });

  it('an .xml file holding a bare mxGraphModel', async () => {
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<mxGraphModel><root><mxCell id="0"/></root></mxGraphModel>';
    expect(await sniffDiagramFile(file(xml, 'export.XML'))).toBe('xml');
  });

  it('other files are not diagrams', async () => {
    expect(await sniffDiagramFile(file('<project><modelVersion>4.0.0</modelVersion></project>', 'pom.xml'))).toBeNull();
    expect(await sniffDiagramFile(file('<mxfile></mxfile>', 'notes.txt'))).toBeNull();
    expect(await sniffDiagramFile(file('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>', 'icon.svg', 'image/svg+xml'))).toBeNull();
    expect(await sniffDiagramFile(file(new Uint8Array([0x89, 0x50, 0x4e]), 'cut.png', 'image/png'))).toBeNull();
    expect(await sniffDiagramFile(file('', 'empty.drawio'))).toBeNull();
  });

  it('reads what the editor loads: the text, or a PNG as a data URI', async () => {
    expect(await readDiagramFile(file(fixture('fixture.drawio'), 'a.drawio'))).toContain('<mxfile');
    expect(await readDiagramFile(file(fixture('fixture.drawio.svg'), 'a.drawio.svg'))).toMatch(/^<svg /);
    expect(await readDiagramFile(file(fixture('fixture.drawio.png'), 'a.drawio.png'))).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
    expect(await readDiagramFile(file(fixture('plain.png'), 'b.png'))).toBeNull();
  });
});

describe('isDiagramText', () => {
  it('draw.io XML, as copied or saved', () => {
    expect(isDiagramText(fixture('fixture.drawio').toString('utf8'))).toBe(true);
    expect(isDiagramText('  \n<mxGraphModel><root/></mxGraphModel>')).toBe(true);
    expect(isDiagramText('\uFEFF<?xml version="1.0"?><mxfile host="x"><diagram/></mxfile>')).toBe(true);
  });

  it('not text that only mentions it', () => {
    expect(isDiagramText('The file starts with <mxfile> and holds diagrams')).toBe(false);
    expect(isDiagramText('<mxfileish/>')).toBe(false);
    expect(isDiagramText('')).toBe(false);
  });
});
