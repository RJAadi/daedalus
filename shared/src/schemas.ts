/**
 * Zod schemas for runtime validation of API requests and responses.
 */

import { z } from 'zod';
import type { Settings } from './types';
import { FLUENT_COLOR_KEYS } from './types';
import { COORD_MAX, MIN_WIDTH } from './geometry';

// ULID validation regex (26 characters, Crockford's Base32)
const ULID_REGEX = /^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{26}$/;

// Valid coordinate range (COORD_MAX from geometry)
const COORD_MIN = 0;

// Session length bounds (days)
export const SESSION_DAYS = { min: 1, max: 365 } as const;

/** A wall-clock time as `HH:MM` (24-hour), as `settings.backup.at` holds it. */
export const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

// Helper to validate ULID format
const ulidSchema = z.string().regex(ULID_REGEX, 'Must be a valid ULID');

// Helper to validate Fluent color keys
const colorSchema = z.enum(FLUENT_COLOR_KEYS);

// Helper to validate coordinates
const coordSchema = z
  .number()
  .int()
  .min(COORD_MIN)
  .max(COORD_MAX);

// A box width: null (automatic) or a set width, whole pixels like coordinates
const widthSchema = z.number().int().min(MIN_WIDTH).max(COORD_MAX).nullable();

// Helper to validate href (http, https, mailto only)
const hrefSchema = z
  .string()
  .refine(
    (href) =>
      href.startsWith('http://') ||
      href.startsWith('https://') ||
      href.startsWith('mailto:'),
    'Link must be http, https, or mailto'
  );

// DocJSON schema
const docJSONSchema: z.ZodType<any> = z.object({
  type: z.literal('doc'),
  content: z.array(z.any()).optional(),
});

// Notebook schemas
export const NotebookCreateSchema = z.object({
  name: z.string().min(1),
  color: colorSchema,
}).strict();

export const NotebookPatchSchema = z.object({
  name: z.string().min(1).optional(),
  color: colorSchema.optional(),
}).strict();

/** Reorder a notebook: right after the live notebook `after` (null = first). */
export const NotebookMoveSchema = z.object({
  after: ulidSchema.nullable(),
}).strict();

// Section schemas
export const SectionCreateSchema = z.object({
  notebookId: ulidSchema,
  name: z.string().min(1),
  color: colorSchema,
}).strict();

export const SectionPatchSchema = z.object({
  name: z.string().min(1).optional(),
  color: colorSchema.optional(),
}).strict();

/** Reorder a section within its notebook: right after the live section `after` (null = first). */
export const SectionMoveSchema = z.object({
  after: ulidSchema.nullable(),
}).strict();

// Page schemas
export const PageCreateSchema = z.object({
  sectionId: ulidSchema,
  title: z.string(),
  parentPageId: ulidSchema.nullable().optional(),
}).strict();

export const PagePatchSchema = z.object({
  title: z.string().optional(),
  /** The date and time shown under the title: an ISO-8601 UTC instant. */
  pageDate: z.string().datetime().optional(),
}).strict();

export const PageMoveSchema = z.object({
  sectionId: ulidSchema,
  parentPageId: ulidSchema.nullable(),
  after: ulidSchema.nullable(),
}).strict();

// Box schemas
export const BoxCreateSchema = z.object({
  id: ulidSchema,
  pageId: ulidSchema,
  x: coordSchema,
  y: coordSchema,
  width: widthSchema,
  z: z.number().int(),
  doc: docJSONSchema,
  conflictOf: ulidSchema.nullable().optional(),
});

export const BoxGeometrySchema = z.object({
  x: coordSchema,
  y: coordSchema,
  width: widthSchema,
  z: z.number().int(),
  geomVersion: z.number().int().nonnegative(),
});

export const BoxDocSchema = z.object({
  doc: docJSONSchema,
  docVersion: z.number().int().nonnegative(),
});

// Diagram schemas
export const DiagramCreateSchema = z.object({
  id: ulidSchema,
  xml: z.string().min(1),
  svg: z.string().min(1),
});

export const DiagramSaveSchema = z.object({
  xml: z.string().min(1),
  svg: z.string().min(1),
  version: z.number().int().nonnegative(),
});

export const DiagramDraftSchema = z.object({
  xml: z.string().min(1),
  // The version the editor's diagram was opened at; the server also checks it is at most the current one
  baseVersion: z.number().int().positive(),
});

// Settings schema (deep partial)
export const SettingsPatchSchema = z
  .object({
    theme: z
      .object({
        preset: z.enum(['communication', 'teal', 'sunset', 'berry', 'custom']).optional(),
        mode: z.enum(['light', 'dark', 'auto']).optional(),
        highContrast: z.boolean().optional(),
        customKey: z.string().nullable().optional(),
      })
      .partial()
      .optional(),
    display: z
      .object({
        motion: z.enum(['system', 'full', 'reduced', 'off']).optional(),
      })
      .partial()
      .optional(),
    page: z
      .object({
        background: z.enum(['plain', 'dots', 'ruled']).optional(),
        codeFontSize: z.number().positive().optional(),
      })
      .partial()
      .optional(),
    editor: z
      .object({
        snap: z.boolean().optional(),
        indentWidth: z.union([z.literal(2), z.literal(4), z.literal(8)]).optional(),
        lineNumbers: z.boolean().optional(),
        spellcheck: z.boolean().optional(),
      })
      .partial()
      .optional(),
    trash: z
      .object({
        retentionDays: z
          .union([z.literal(7), z.literal(14), z.literal(30), z.literal(60), z.literal(90)])
          .optional(),
      })
      .partial()
      .optional(),
    backup: z
      .object({
        schedule: z.enum(['off', 'daily', 'weekly']).optional(),
        at: z.string().regex(HHMM, 'Expected a time as HH:MM').optional(),
        retention: z.number().int().nonnegative().optional(),
      })
      .partial()
      .optional(),
    security: z
      .object({
        sessionDays: z.number().int().min(SESSION_DAYS.min).max(SESSION_DAYS.max).optional(),
      })
      .partial()
      .optional(),
  })
  .partial();

// Trash schemas
export const TrashKindSchema = z.enum(['notebook', 'section', 'page']);

// Export href validation for use in other modules
export { hrefSchema };
