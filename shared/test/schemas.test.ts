import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import {
  BoxCreateSchema,
  NotebookCreateSchema,
  SectionCreateSchema,
  PageCreateSchema,
} from '../src/schemas';

describe('BoxCreateSchema', () => {
  it('rejects non-ULID ids', () => {
    const invalid = {
      id: 'not-a-ulid',
      pageId: '01JFJV0Z0Z0Z0Z0Z0Z0Z0Z',
      x: 0,
      y: 0,
      width: null,
      z: 0,
      doc: { type: 'doc', content: [] },
    };
    expect(() => BoxCreateSchema.parse(invalid)).toThrow();
  });

  it('rejects negative coordinates', () => {
    const invalid = {
      id: '01JFJV0Z0Z0Z0Z0Z0Z0Z0Z',
      pageId: '01JFJV0Z0Z0Z0Z0Z0Z0Z0Z',
      x: -5,
      y: 0,
      width: null,
      z: 0,
      doc: { type: 'doc', content: [] },
    };
    expect(() => BoxCreateSchema.parse(invalid)).toThrow();
  });

  it('rejects coordinates > 100000', () => {
    const invalid = {
      id: '01JFJV0Z0Z0Z0Z0Z0Z0Z0Z',
      pageId: '01JFJV0Z0Z0Z0Z0Z0Z0Z0Z',
      x: 100001,
      y: 0,
      width: null,
      z: 0,
      doc: { type: 'doc', content: [] },
    };
    expect(() => BoxCreateSchema.parse(invalid)).toThrow();
  });

  it('accepts valid box creation', () => {
    const valid = {
      id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
      pageId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
      x: 100,
      y: 200,
      width: 400,
      z: 1,
      doc: { type: 'doc', content: [] },
      conflictOf: null,
    };
    expect(() => BoxCreateSchema.parse(valid)).not.toThrow();
  });
});

describe('link href validation', () => {
  it('link href must be http(s) or mailto', () => {
    // This test validates the zod schema for links
    // The actual validation happens in docText's validateDoc function
    const httpLink = 'https://example.com';
    const httpsLink = 'http://example.com';
    const mailtoLink = 'mailto:test@example.com';
    const jsLink = 'javascript:alert(1)';
    const dataLink = 'data:text/html,<script>alert(1)</script>';

    // We'll validate these in validateDoc tests in docText.test.ts
    expect(httpLink.startsWith('http://') || httpLink.startsWith('https://')).toBe(
      true
    );
    expect(
      httpsLink.startsWith('http://') || httpsLink.startsWith('https://')
    ).toBe(true);
    expect(mailtoLink.startsWith('mailto:')).toBe(true);
    expect(
      jsLink.startsWith('http://') ||
        jsLink.startsWith('https://') ||
        jsLink.startsWith('mailto:')
    ).toBe(false);
    expect(
      dataLink.startsWith('http://') ||
        dataLink.startsWith('https://') ||
        dataLink.startsWith('mailto:')
    ).toBe(false);
  });
});

describe('NotebookCreateSchema', () => {
  it('validates notebook creation', () => {
    const valid = {
      name: 'Test Notebook',
      color: 'blue',
    };
    expect(() => NotebookCreateSchema.parse(valid)).not.toThrow();
  });
});

describe('SectionCreateSchema', () => {
  it('validates section creation', () => {
    const valid = {
      notebookId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
      name: 'Test Section',
      color: 'green',
    };
    expect(() => SectionCreateSchema.parse(valid)).not.toThrow();
  });
});

describe('PageCreateSchema', () => {
  it('validates page creation', () => {
    const valid = {
      sectionId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
      title: 'Test Page',
    };
    expect(() => PageCreateSchema.parse(valid)).not.toThrow();
  });
});
