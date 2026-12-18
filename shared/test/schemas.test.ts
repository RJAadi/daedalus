import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import {
  BoxCreateSchema,
  BoxGeometrySchema,
  NotebookCreateSchema,
  SectionCreateSchema,
  PageCreateSchema,
  SettingsPatchSchema,
  hrefSchema,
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

  it('takes a null width or a whole number from 120 to 100000', () => {
    const box = (width: number | null) => ({
      id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
      pageId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
      x: 0,
      y: 0,
      width,
      z: 0,
      doc: { type: 'doc', content: [] },
    });
    for (const width of [null, 120, 640, 100000]) {
      expect(BoxCreateSchema.safeParse(box(width)).success).toBe(true);
      expect(BoxGeometrySchema.safeParse({ ...box(width), geomVersion: 1 }).success).toBe(true);
    }
    for (const width of [0, 1, 119, 120.5, 100001, 1e300, Infinity, NaN]) {
      expect(BoxCreateSchema.safeParse(box(width)).success).toBe(false);
      expect(BoxGeometrySchema.safeParse({ ...box(width), geomVersion: 1 }).success).toBe(false);
    }
  });
});

describe('hrefSchema', () => {
  it('accepts http links', () => {
    expect(() => hrefSchema.parse('http://example.com')).not.toThrow();
  });

  it('accepts https links', () => {
    expect(() => hrefSchema.parse('https://example.com')).not.toThrow();
  });

  it('accepts mailto links', () => {
    expect(() => hrefSchema.parse('mailto:test@example.com')).not.toThrow();
  });

  it('rejects javascript: links', () => {
    expect(() => hrefSchema.parse('javascript:alert(1)')).toThrow();
  });

  it('rejects data: links', () => {
    expect(() => hrefSchema.parse('data:text/html,<script>alert(1)</script>')).toThrow();
  });

  it('rejects ftp: links', () => {
    expect(() => hrefSchema.parse('ftp://example.com')).toThrow();
  });

  it('rejects relative links', () => {
    expect(() => hrefSchema.parse('/path/to/file')).toThrow();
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

describe('SettingsPatchSchema', () => {
  it('takes a backup time only as HH:MM (24-hour)', () => {
    for (const at of ['00:00', '03:00', '09:05', '23:59']) {
      expect(SettingsPatchSchema.safeParse({ backup: { at } }).success, at).toBe(true);
    }
    for (const at of ['3:00', '24:00', '12:60', '03:00:00', '03h00', ' 03:00', '']) {
      expect(SettingsPatchSchema.safeParse({ backup: { at } }).success, at).toBe(false);
    }
  });
});
