import { describe, it, expect } from 'vitest';
import { createTestDb, createTestClock } from './helpers.ts';
import { seed } from '../src/seed.ts';
import * as notebooksRepo from '../src/repo/notebooks.ts';
import * as sectionsRepo from '../src/repo/sections.ts';
import * as pagesRepo from '../src/repo/pages.ts';
import * as boxesRepo from '../src/repo/boxes.ts';
import * as diagramsRepo from '../src/repo/diagrams.ts';
import * as secretsRepo from '../src/repo/secrets.ts';
import { docText } from '@daedalus/shared';

describe('seed', () => {
  it('first run creates "My notebook" › "Quick notes" › "Welcome to Daedalus" with a text box, a shell code block and the welcome diagram', async () => {
    const db = createTestDb();
    const clock = createTestClock();

    await seed(db, clock);

    // Check notebook
    const notebooks = notebooksRepo.list(db);
    expect(notebooks).toHaveLength(1);
    expect(notebooks[0].name).toBe('My notebook');
    expect(notebooks[0].color).toBe('blue');

    // Check section
    const sections = sectionsRepo.list(db);
    expect(sections).toHaveLength(1);
    expect(sections[0].name).toBe('Quick notes');
    expect(sections[0].color).toBe('blue');
    expect(sections[0].notebookId).toBe(notebooks[0].id);

    // Check page
    const pages = pagesRepo.list(db);
    expect(pages).toHaveLength(1);
    expect(pages[0].title).toBe('Welcome to Daedalus');
    expect(pages[0].sectionId).toBe(sections[0].id);

    // Check boxes
    const boxes = boxesRepo.listByPage(db, pages[0].id);
    expect(boxes).toHaveLength(3);

    // Find boxes by content type
    const textBox = boxes.find((b) => {
      const text = docText(b.doc);
      return text.includes('Welcome') && !text.includes('kubectl');
    });
    const codeBox = boxes.find((b) => {
      const doc = b.doc;
      const first = doc.content?.[0];
      return first && typeof first === 'object' && 'type' in first && first.type === 'code_block';
    });
    const diagramBox = boxes.find((b) => {
      const doc = b.doc;
      const first = doc.content?.[0];
      return first && typeof first === 'object' && 'type' in first && first.type === 'diagram';
    });

    expect(textBox).toBeDefined();
    expect(codeBox).toBeDefined();
    expect(diagramBox).toBeDefined();

    // Verify code block
    const codeContent = codeBox!.doc.content![0] as any;
    expect(codeContent.type).toBe('code_block');
    expect(codeContent.attrs.language).toBe('shell');
    expect(codeContent.attrs.languageSource).toBe('user');
    if (codeContent.content && codeContent.content[0]) {
      const codeText = codeContent.content[0].text;
      expect(codeText).toContain('kubectl');
    } else {
      throw new Error('Code block content is missing');
    }

    // Verify diagram
    const diagramContent = diagramBox!.doc.content![0] as any;
    expect(diagramContent.type).toBe('diagram');
    const diagramId = diagramContent.attrs.diagramId;
    expect(diagramId).toBeTruthy();

    // Check diagram exists
    const diagram = diagramsRepo.get(db, diagramId);
    expect(diagram).toBeDefined();
    expect(diagram.xml).toBeDefined();
    expect(diagram.xml).toContain('mxGraphModel');

    // Check the preview SVG exists via the preview function
    const preview = diagramsRepo.preview(db, diagramId);
    expect(preview.svg).toBeDefined();
    expect(preview.svg).toContain('<svg');

    // Check boxes are on 8px grid
    for (const box of boxes) {
      expect(box.x % 8).toBe(0);
      expect(box.y % 8).toBe(0);
    }

    // Check server_secret was created
    const serverSecret = secretsRepo.get(db, 'server_secret');
    expect(serverSecret).toBeTruthy();
    if (serverSecret) {
      expect(serverSecret.length).toBeGreaterThan(20);
    }

    db.close();
  });

  it('a second start adds nothing', async () => {
    const db = createTestDb();
    const clock = createTestClock();

    await seed(db, clock);
    const notebooksAfterFirst = notebooksRepo.list(db);
    const sectionsAfterFirst = sectionsRepo.list(db);
    const pagesAfterFirst = pagesRepo.list(db);

    await seed(db, clock);
    const notebooksAfterSecond = notebooksRepo.list(db);
    const sectionsAfterSecond = sectionsRepo.list(db);
    const pagesAfterSecond = pagesRepo.list(db);

    expect(notebooksAfterSecond).toEqual(notebooksAfterFirst);
    expect(sectionsAfterSecond).toEqual(sectionsAfterFirst);
    expect(pagesAfterSecond).toEqual(pagesAfterFirst);

    db.close();
  });

  it('envPasscode sets the passcode hash', async () => {
    const db = createTestDb();
    const clock = createTestClock();

    await seed(db, clock, 'test1234');

    const passcodeHash = secretsRepo.get(db, 'passcode_hash');
    expect(passcodeHash).toBeTruthy();
    expect(passcodeHash).toContain('scrypt$');

    db.close();
  });
});
