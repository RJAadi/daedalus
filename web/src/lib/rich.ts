/**
 * Short text with bold runs, for the snackbar and dialogs: a page's title is
 * shown in bold rather than in quotes. Plain strings are fine where nothing is
 * bold.
 */

export type RichPart = string | { strong: string };
export type Rich = string | RichPart[];

export function richParts(text: Rich): RichPart[] {
  return typeof text === 'string' ? [text] : text;
}

/** The words alone, for a live region's text, logs and tests. */
export function plainText(text: Rich): string {
  return richParts(text)
    .map((p) => (typeof p === 'string' ? p : p.strong))
    .join('');
}
