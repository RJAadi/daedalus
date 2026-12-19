/**
 * Uploading an image: a PNG, JPEG, GIF or WebP of 25 MB at most, checked
 * here before anything is sent (the server checks again).
 *
 * - The bytes decide the type, not the file's name or label: a file is sent
 *   as the type its first bytes are, and one that is none of the four is
 *   refused ("Only PNG, JPEG, GIF and WebP images can be added."). Over
 *   25 MB: "Images can be up to 25 MB." The server's 413 and 415 say the same.
 * - An upload that runs longer than a moment shows "Uploading image…" until
 *   the last one running is done; a quick one shows nothing, so the snackbar
 *   that was up (an Undo, say) stays. A refusal said while uploads run
 *   replaces the notice for its time; once it goes, the notice comes back if
 *   any are still running.
 * - Any other failure (no connection, the server's error) says "Couldn’t
 *   upload the image. Try again." A session that ended (401) says nothing:
 *   Login is up, as for any other call.
 * - A file that can't be read says "Couldn’t read the file." That covers a
 *   folder dropped as a file, and a file changed or gone since it was dropped.
 * - The width it goes in at: its own, or half its pixels for a PNG made for a
 *   2× screen, a third for 3× (`imageDisplayWidth`). It is read from the same
 *   first bytes that give its type.
 *
 * The promise rejects with `UploadFailed` once the snackbar has said why, so
 * the caller only has to leave things as they were.
 *
 * `pickImage` asks the system's file picker for one image.
 */

import { ASSET_MIMES, IMAGE_HEAD_BYTES, IMAGE_MAX_BYTES, imageDisplayWidth, sniffImage, type Asset } from '@daedalus/shared';
import { api, ApiError } from '../lib/api.ts';
import { readBytes } from '../lib/bytes.ts';
import { snackbar as appSnackbar, type SnackbarStore } from '../ui/snackbar.svelte.ts';

export const UPLOADING_TEXT = 'Uploading image…';
export const TOO_LARGE_TEXT = 'Images can be up to 25 MB.';
export const NOT_AN_IMAGE_TEXT = 'Only PNG, JPEG, GIF and WebP images can be added.';
export const FAILED_TEXT = 'Couldn’t upload the image. Try again.';
export const UNREADABLE_TEXT = 'Couldn’t read the file.';

/** How long an upload runs before the snackbar says so. */
export const NOTICE_AFTER_MS = 300;

export type UploadProblem = 'too_large' | 'unsupported_type' | 'unreadable' | 'failed';

const TEXT: Record<UploadProblem, string> = {
  too_large: TOO_LARGE_TEXT,
  unsupported_type: NOT_AN_IMAGE_TEXT,
  unreadable: UNREADABLE_TEXT,
  failed: FAILED_TEXT,
};

/** An image that wasn't uploaded; the snackbar has said why. */
export class UploadFailed extends Error {
  constructor(
    readonly reason: UploadProblem,
    cause?: unknown
  ) {
    super(`The image wasn’t uploaded (${reason})`, { cause });
    this.name = 'UploadFailed';
  }
}

/** An image uploaded: the asset the server keeps, and the width it goes in at (null: its own). */
export interface UploadedImage {
  asset: Asset;
  displayWidth: number | null;
}

export interface UploaderDeps {
  /** Send the bytes (labelled with their type) under the file's name: the asset the server keeps. */
  send(file: Blob, filename: string): Promise<Asset>;
  snackbar: Pick<SnackbarStore, 'show' | 'dismiss' | 'current'>;
}

/** An `uploadImage` that sends through `send` and speaks through `snackbar`. */
export function createUploader({ send, snackbar }: UploaderDeps): (file: File) => Promise<UploadedImage> {
  let running = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let notice: number | null = null;
  /** The refusal last said: while it is up, the notice waits for it to go. */
  let refusal: number | null = null;

  const showNotice = () => {
    if (running) notice = snackbar.show({ text: UPLOADING_TEXT, timeoutMs: 0 });
  };

  const begin = () => {
    if (running++) return;
    timer = setTimeout(() => {
      timer = null;
      if (refusal === null || snackbar.current?.id !== refusal) showNotice();
    }, NOTICE_AFTER_MS);
  };

  const end = () => {
    if (--running) return;
    if (timer) clearTimeout(timer);
    timer = null;
    // Only the notice: a message that replaced it (a failure) stays
    if (notice !== null) snackbar.dismiss(notice);
    notice = null;
  };

  /** Say why, over the notice if it is up (or due); the notice comes back after, if any still run. */
  const refuse = (reason: UploadProblem, cause?: unknown) => {
    if (timer) clearTimeout(timer);
    timer = null;
    refusal = snackbar.show({ text: TEXT[reason], ondismiss: showNotice });
    return new UploadFailed(reason, cause);
  };

  /** The file's first bytes; a file that can't be read (a folder, one gone since) is refused. */
  const headOf = async (file: File): Promise<Uint8Array> => {
    try {
      return await readBytes(file.slice(0, IMAGE_HEAD_BYTES));
    } catch (error) {
      console.warn('Couldn’t read the file', error);
      throw refuse('unreadable', error);
    }
  };

  return async function uploadImage(file: File): Promise<UploadedImage> {
    if (file.size > IMAGE_MAX_BYTES) throw refuse('too_large');
    const head = file.size ? await headOf(file) : null;
    const mime = head && sniffImage(head);
    if (!head || !mime) throw refuse('unsupported_type');
    begin();
    try {
      // The same bytes, labelled as what they are
      const asset = await send(file.slice(0, file.size, mime), file.name);
      return { asset, displayWidth: imageDisplayWidth(head) };
    } catch (error) {
      // A session that ended: Login is up, and says it
      if (error instanceof ApiError && error.status === 401) throw new UploadFailed('failed', error);
      const code = error instanceof ApiError ? error.code : null;
      if (code === 'too_large' || code === 'unsupported_type') throw refuse(code, error);
      console.warn('Couldn’t upload the image', error);
      throw refuse('failed', error);
    } finally {
      end();
    }
  };
}

/** Upload an image to the server, as the app does it. */
export const uploadImage = createUploader({ send: (file, filename) => api.assets.upload(file, filename), snackbar: appSnackbar });

/** An earlier pick still open: the browser never said it was cancelled. A new pick ends it, as cancelled. */
let open: ((file: File | null) => void) | null = null;

/**
 * The system's file picker for one image (PNG, JPEG, GIF or WebP): the file
 * picked, or null when the picker was cancelled. Call it from the press that
 * asks for it (a browser only opens a picker for one).
 */
export function pickImage(): Promise<File | null> {
  open?.(null);
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = ASSET_MIMES.join(',');
  input.hidden = true;
  document.body.append(input);
  return new Promise((resolve) => {
    const done = (file: File | null) => {
      input.remove();
      if (open === done) open = null;
      resolve(file);
    };
    open = done;
    input.addEventListener('change', () => done(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => done(null), { once: true });
    input.click();
  });
}
