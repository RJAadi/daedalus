/**
 * Database seed: initial notebook, section, page and welcome content
 */

import { ulid } from 'ulid';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyBetween } from 'fractional-indexing';
import { tx, type DatabaseSync } from './db/db.ts';
import type { Clock } from './config.ts';
import type { DocJSON } from '../../shared/src/types.ts';
import * as notebooksRepo from './repo/notebooks.ts';
import * as sectionsRepo from './repo/sections.ts';
import * as pagesRepo from './repo/pages.ts';
import * as boxesRepo from './repo/boxes.ts';
import * as diagramsRepo from './repo/diagrams.ts';
import * as secretsRepo from './repo/secrets.ts';
import { hashPasscode } from './security/passcode.ts';

/**
 * First-run seed: creates initial notebook, section, page and welcome content if database is empty.
 * Also handles env passcode hashing if provided and no hash exists yet.
 *
 * The first run is one transaction, the env passcode hashed before it (hashing
 * is async), so a crash part-way leaves an empty database that the next start
 * seeds again, rather than a notebook with no server secret.
 */
export async function seed(db: DatabaseSync, clock: Clock, envPasscode?: string | null): Promise<void> {
  // Check if database has ever been seeded by looking for server_secret
  const serverSecret = secretsRepo.get(db, 'server_secret');
  if (serverSecret) {
    // Already seeded, but still check for env passcode
    if (envPasscode) {
      await seedEnvPasscode(db, envPasscode);
    }
    return;
  }

  if (envPasscode) checkEnvPasscode(envPasscode);
  const passcodeHash = envPasscode ? await hashPasscode(envPasscode) : null;
  const now = new Date(clock.now()).toISOString();
  tx(db, () => seedFirstRun(db, now, passcodeHash));
}

/** The first run's rows and secrets; runs inside the caller's transaction. */
function seedFirstRun(db: DatabaseSync, now: string, passcodeHash: string | null): void {
  // Create notebook "My notebook"
  const notebook = notebooksRepo.create(db, { name: 'My notebook', color: 'blue' }, now);

  // Create section "Quick notes"
  const section = sectionsRepo.create(db, { notebookId: notebook.id, name: 'Quick notes', color: 'blue' }, now);

  // Create page "Welcome to Daedalus"
  const page = pagesRepo.create(db, { sectionId: section.id, title: 'Welcome to Daedalus' }, now);

  // Create welcome diagram
  const diagramXml = readWelcomeDiagram('welcome-diagram.xml');
  const diagramSvg = readWelcomeDiagram('welcome-diagram.svg');
  const diagramId = ulid();
  diagramsRepo.create(db, { id: diagramId, xml: diagramXml, svg: diagramSvg }, now);

  // Create three boxes on 8px grid
  const startX = 16;
  let currentY = 16;

  // Box 1: Text box
  const textDoc: DocJSON = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Welcome to Daedalus! This is a free-form notes app.' },
        ],
      },
    ],
  };
  boxesRepo.create(
    db,
    {
      id: ulid(),
      pageId: page.id,
      x: startX,
      y: currentY,
      width: null,
      z: 0,
      doc: textDoc,
    },
    now
  );
  currentY += 80; // Space for next box

  // Box 2: Code block
  const codeDoc: DocJSON = {
    type: 'doc',
    content: [
      {
        type: 'code_block',
        attrs: {
          language: 'shell',
          languageSource: 'user',
        },
        content: [
          {
            type: 'text',
            text: 'kubectl get pods -A\nkubectl describe pod <pod-name>\nkubectl logs <pod-name>',
          },
        ],
      },
    ],
  };
  boxesRepo.create(
    db,
    {
      id: ulid(),
      pageId: page.id,
      x: startX,
      y: currentY,
      width: null,
      z: 1,
      doc: codeDoc,
    },
    now
  );
  currentY += 160; // Space for next box

  // Box 3: Diagram
  const diagramDoc: DocJSON = {
    type: 'doc',
    content: [
      {
        type: 'diagram',
        attrs: {
          diagramId,
        },
      },
    ],
  };
  boxesRepo.create(
    db,
    {
      id: ulid(),
      pageId: page.id,
      x: startX,
      y: currentY,
      width: null,
      z: 2,
      doc: diagramDoc,
    },
    now
  );

  // Generate server secret (32 random bytes, base64url)
  const serverSecret = randomBytes(32).toString('base64url');
  secretsRepo.set(db, 'server_secret', serverSecret);

  // Initialize session epoch
  if (!secretsRepo.get(db, 'session_epoch')) {
    secretsRepo.set(db, 'session_epoch', '0');
  }

  // Store the env passcode's hash if one was given
  if (passcodeHash && !secretsRepo.get(db, 'passcode_hash')) {
    secretsRepo.set(db, 'passcode_hash', passcodeHash);
  }
}

/** An env passcode outside 4 to 128 characters stops the server. */
function checkEnvPasscode(passcode: string): void {
  if (passcode.length < 4 || passcode.length > 128) {
    console.error(`Error: DAEDALUS_PASSCODE must be between 4 and 128 characters (got ${passcode.length})`);
    process.exit(1);
  }
}

/**
 * When a database already has items but DAEDALUS_PASSCODE is set and there's
 * no hash yet, hash and store it. That way an operator can set the passcode
 * via an env update without losing data.
 */
async function seedEnvPasscode(db: DatabaseSync, passcode: string): Promise<void> {
  checkEnvPasscode(passcode);
  if (secretsRepo.get(db, 'passcode_hash')) return;
  const hash = await hashPasscode(passcode);
  secretsRepo.set(db, 'passcode_hash', hash);
}

/**
 * Reads a welcome diagram file from server/src/seed/ (dev) or server/dist/seed/ (bundle).
 */
function readWelcomeDiagram(filename: string): string {
  const thisFile = fileURLToPath(import.meta.url);
  const thisDir = dirname(thisFile);
  const path = join(thisDir, 'seed', filename);
  return readFileSync(path, 'utf8');
}
