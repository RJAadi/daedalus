import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { labelsFromXml } from '../src/diagrams/labels.ts';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

const EXPECTED = ['Load balancer', 'Bold label', 'Cache tier Redis & Valkey', 'aiplatform endpoint', 'calls'];

describe('labelsFromXml', () => {
  test('plain and compressed fixtures give the same labels', () => {
    const compressed = fixture('compressed.drawio');
    expect(compressed).not.toContain('<mxGraphModel'); // really compressed
    expect(labelsFromXml(fixture('plain.drawio'))).toEqual(EXPECTED);
    expect(labelsFromXml(compressed)).toEqual(EXPECTED);
  });

  test('strips HTML from labels', () => {
    const labels = labelsFromXml(fixture('plain.drawio'));
    expect(labels).toContain('Bold label');
    expect(labels.join(' ')).not.toMatch(/[<>]|&\w+;/);
  });

  test('reads a bare mxGraphModel and the seeded welcome diagram', () => {
    const bare =
      '<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>' +
      '<object label="Queue &amp; worker" id="2"><mxCell vertex="1" parent="1"/></object>' +
      "<mxCell id='3' value='single &apos;quoted&apos;' vertex='1' parent='1'/></root></mxGraphModel>";
    expect(labelsFromXml(bare)).toEqual(['Queue & worker', "single 'quoted'"]);

    const welcome = readFileSync(new URL('../src/seed/welcome-diagram.xml', import.meta.url), 'utf8');
    expect(labelsFromXml(welcome)).toEqual(['Notes', 'Daedalus']);
  });

  test('a diagram that does not decode gives no labels instead of throwing', () => {
    expect(labelsFromXml('<mxfile><diagram id="x">not base64 at all!</diagram></mxfile>')).toEqual([]);
    expect(labelsFromXml('')).toEqual([]);
  });
});
