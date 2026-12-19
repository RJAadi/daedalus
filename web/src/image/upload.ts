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
 *   that was up (an Undo, say) stays.
 * - Any other failure (no connection, the server's error, a session that
 *   ended) says "Couldn’t upload the image. Try again."
 *
 * The promise rejects with `UploadFailed` once the snackbar has said why, so
 * the caller only has to leave things as they were.
 *
 * `pickImage` asks the system's file picker for one image.
 */

import { ASSET_MIMES, IMAGE_MAX_BYTES, IMAGE_SNIFF_BYTES, sniffImage, type Asset } from '@daedalus/shared';
import { api, ApiError } from '../lib/api.ts';
import { readBytes } from '../lib/bytes.ts';
import { snackbar as appSnackbar, type SnackbarStore } from '../ui/snackbar.svelte.ts';

export const UPLOADING_TEXT = 'Uploading image…';
export const TOO_LARGE_TEXT = 'Images can be up to 25 MB.';
export const NOT_AN_IMAGE_TEXT = 'Only PNG, JPEG, GIF and WebP images can be added.';
export const FAILED_TEXT = 'Couldn’t upload the image. Try again.';

/** How long an upload runs before the snackbar says so. */
export const NOTICE_AFTER_MS = 300;

export type UploadProblem = 'too_large' | 'unsupported_type' | 'failed';

const TEXT: Record<UploadProblem, string> = { too_large: TOO_LARGE_TEXT, unsupported_type: NOT_AN_IMAGE_TEXT, failed: FAILED_TEXT };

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

export interface UploaderDeps {
  /** Send the bytes (labelled with their type) under the file's name: the asset the server keeps. */
  send(file: Blob, filename: string): Promise<Asset>;
  snackbar: Pick<SnackbarStore, 'show' | 'dismiss'>;
}

/** An `uploadImage` that sends through `send` and speaks through `snackbar`. */
export function createUploader({ send, snackbar }: UploaderDeps): (file: File) => Promise<Asset> {
  let running = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let notice: number | null = null;

  const begin = () => {
    if (running++) return;
    timer = setTimeout(() => {
      timer = null;
      notice = snackbar.show({ text: UPLOADING_TEXT, timeoutMs: 0 });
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

  const refuse = (reason: UploadProblem, cause?: unknown) => {
    snackbar.show({ text: TEXT[reason] });
    return new UploadFailed(reason, cause);
  };

  return async function uploadImage(file: File): Promise<Asset> {
    if (file.size > IMAGE_MAX_BYTES) throw refuse('too_large');
    const mime = file.size ? sniffImage(await readBytes(file.slice(0, IMAGE_SNIFF_BYTES))) : null;
    if (!mime) throw refuse('unsupported_type');
    begin();
    try {
      // The same bytes, labelled as what they are
      return await send(file.slice(0, file.size, mime), file.name);
    } catch (error) {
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

/** The picker left open by an earlier pick (the browser didn't say it was cancelled). */
let open: HTMLInputElement | null = null;

/**
 * The system's file picker for one image (PNG, JPEG, GIF or WebP): the file
 * picked, or null when the picker was cancelled. Call it from the press that
 * asks for it (a browser only opens a picker for one).
 */
export function pickImage(): Promise<File | null> {
  open?.remove();
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = ASSET_MIMES.join(',');
  input.hidden = true;
  document.body.append(input);
  open = input;
  return new Promise((resolve) => {
    const done = (file: File | null) => {
      input.remove();
      if (open === input) open = null;
      resolve(file);
    };
    input.addEventListener('change', () => done(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => done(null), { once: true });
    input.click();
  });
}
