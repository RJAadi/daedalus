/**
 * A code block's indentation, read from its own text: Tab and Shift-Tab
 * indent and outdent with what the content already uses.
 *
 * - Tabs, when most indented lines start with a tab;
 * - otherwise spaces: the widest of 8, 4 and 2 that divides every line's
 *   leading spaces (code indented in fours at 4, 8 and 12 is 4, not 2);
 * - otherwise (no indentation, or spaces no unit divides) 2 for JSON and
 *   YAML, and the Settings default for everything else.
 *
 * Blank and whitespace-only lines don't count.
 */

import { LANGUAGES, type LanguageId } from '@daedalus/shared';
import type { IndentInfo } from '../types.ts';

const UNITS = [8, 4, 2] as const;

export function detectIndent(text: string, language: LanguageId, fallback: 2 | 4 | 8): IndentInfo {
  let tabbed = 0;
  const spaces: number[] = [];
  for (const line of text.split('\n')) {
    const first = line.charCodeAt(0);
    if (first !== 9 && first !== 32) continue;
    if (!line.trim()) continue;
    if (first === 9) tabbed++;
    else spaces.push(line.length - line.replace(/^ +/, '').length);
  }
  const indented = tabbed + spaces.length;
  if (indented && tabbed > indented / 2) return { unit: '\t' };
  const width = spaces.length ? UNITS.find((u) => spaces.every((n) => n % u === 0)) : undefined;
  const chosen = width ?? LANGUAGES.find((l) => l.id === language)?.defaultIndent ?? fallback;
  return { unit: ' '.repeat(chosen) };
}
