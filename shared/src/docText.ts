/**
 * Document text extraction, validation, and reference tracking.
 */

import { Node } from 'prosemirror-model';
import { schema } from './docSchema';
import { hrefSchema } from './schemas';
import type { DocJSON, Id } from './types';

/** Error thrown when document validation fails */
export class DocError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'DocError';
    if (cause instanceof Error) {
      this.cause = cause;
    }
  }
}

/**
 * Validate a document JSON and return it typed.
 * @param input - Unknown input to validate
 * @returns Validated DocJSON
 * @throws DocError if validation fails
 */
export function validateDoc(input: unknown): DocJSON {
  if (!input || typeof input !== 'object') {
    throw new DocError('Document must be an object');
  }

  const doc = input as Record<string, unknown>;

  if (doc.type !== 'doc') {
    throw new DocError('Document type must be "doc"');
  }

  try {
    // Use ProseMirror's fromJSON to validate structure
    const node = Node.fromJSON(schema, input);
    // Run the schema's validation checks
    node.check();

    // Validate all link hrefs (data comes from JSON, not DOM parsing)
    function validateLinks(nodeData: any): void {
      if (nodeData.marks && Array.isArray(nodeData.marks)) {
        for (const mark of nodeData.marks) {
          if (mark.type === 'link') {
            const href = mark.attrs?.href;
            if (typeof href !== 'string') {
              throw new DocError('Link mark must have an href string');
            }
            const result = hrefSchema.safeParse(href);
            if (!result.success) {
              throw new DocError(`Invalid link href: ${href}`);
            }
          }
        }
      }

      if (nodeData.content && Array.isArray(nodeData.content)) {
        nodeData.content.forEach(validateLinks);
      }
    }

    validateLinks(input);

    // If successful, return the typed input
    return input as DocJSON;
  } catch (error) {
    if (error instanceof DocError) {
      throw error;
    }
    throw new DocError(
      'Invalid document structure',
      error instanceof Error ? error : undefined
    );
  }
}

/**
 * Extract plain text from a document for full-text search.
 * Blocks are separated by newlines, list items each on their own line,
 * code text is included verbatim, and diagram/image nodes contribute nothing.
 * @param doc - The document JSON
 * @returns Plain text representation
 */
export function docText(doc: DocJSON): string {
  return blocksText(doc, false);
}

/**
 * A document's search text in its two parts: `text`, everything but code
 * (as docText lays it out), and `code`, each code block's text verbatim,
 * one block after another on its own lines. Search indexes them apart, so a
 * hit can say whether it matched text or code.
 * @param doc - The document JSON
 */
export function docSearchText(doc: DocJSON): { text: string; code: string } {
  const code: string[] = [];
  const collect = (node: any) => {
    if (node.type === 'code_block') code.push(blocksText(node, false));
    else if (Array.isArray(node.content)) node.content.forEach(collect);
  };
  collect(doc);
  return { text: blocksText(doc, true), code: code.join('\n') };
}

/** docText's walk; `noCode` leaves code blocks out. */
function blocksText(doc: any, noCode: boolean): string {
  const blocks: string[] = [];

  function extractFromNode(node: any): string {
    // Handle text nodes
    if (node.type === 'text') {
      return node.text || '';
    }

    // Handle block atoms that contribute nothing (and code, when it is left out)
    if (node.type === 'diagram' || node.type === 'image' || (noCode && node.type === 'code_block')) {
      return '';
    }

    // Handle nodes with content
    if (node.content && Array.isArray(node.content)) {
      // For list items, each gets its own line
      if (node.type === 'list_item' || node.type === 'task_item') {
        const text = node.content.map(extractFromNode).join('');
        return text;
      }

      // For other containers, concatenate content
      return node.content.map(extractFromNode).join('');
    }

    return '';
  }

  function processBlock(node: any) {
    if (node.type === 'doc') {
      // Process top-level blocks
      if (node.content && Array.isArray(node.content)) {
        node.content.forEach(processBlock);
      }
    } else if (node.type === 'bullet_list' || node.type === 'ordered_list' || node.type === 'task_list') {
      // For lists, each item is its own block
      if (node.content && Array.isArray(node.content)) {
        node.content.forEach((item: any) => {
          blocks.push(extractFromNode(item));
        });
      }
    } else if (!(noCode && node.type === 'code_block')) {
      // All other blocks
      blocks.push(extractFromNode(node));
    }
  }

  processBlock(doc);

  return blocks.join('\n');
}

/**
 * Extract diagram and asset IDs from a document.
 * Each ID appears once in the result, even if referenced multiple times.
 * @param doc - The document JSON
 * @returns Object with diagramIds and assetIds arrays
 */
export function docRefs(doc: DocJSON): { diagramIds: Id[]; assetIds: Id[] } {
  const diagramIds = new Set<Id>();
  const assetIds = new Set<Id>();

  function traverse(node: any) {
    if (node.type === 'diagram' && node.attrs?.diagramId) {
      diagramIds.add(node.attrs.diagramId);
    } else if (node.type === 'image' && node.attrs?.assetId) {
      assetIds.add(node.attrs.assetId);
    }

    if (node.content && Array.isArray(node.content)) {
      node.content.forEach(traverse);
    }
  }

  traverse(doc);

  return {
    diagramIds: Array.from(diagramIds),
    assetIds: Array.from(assetIds),
  };
}
