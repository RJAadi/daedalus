import { afterEach, describe, expect, it, vi } from 'vitest';
import { IMAGE_MAX_BYTES, type Asset } from '@daedalus/shared';
import { createUploader, FAILED_TEXT, NOT_AN_IMAGE_TEXT, TOO_LARGE_TEXT, UPLOADING_TEXT } from '../src/image/upload.ts';
import { ApiError } from '../src/lib/api.ts';
import { SnackbarStore } from '../src/ui/snackbar.svelte.ts';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1];
const MB = 1024 * 1024;

const file = (bytes: number[] | Uint8Array, name: string, type = '') => new File([new Uint8Array(bytes)], name, { type });

const asset = (over: Partial<Asset> = {}): Asset => ({
  id: '01ASSET',
  sha256: 'ab'.repeat(32),
  mime: 'image/png',
  size: 12,
  filename: 'shot.png',
  createdAt: '2026-12-19T10:00:00.000Z',
  ...over,
});

/** The uploader with a send that answers as told, and the snackbar it speaks through. */
function setup(answer: () => Promise<Asset> = async () => asset()) {
  const snackbar = new SnackbarStore();
  const send = vi.fn((_blob: Blob, _filename: string) => answer());
  const uploadImage = createUploader({ send, snackbar });
  return { snackbar, send, uploadImage };
}

/** What a Blob holds, read as jsdom can (no Blob.arrayBuffer there). */
const bytesOf = (blob: Blob) =>
  new Promise<number[]>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve([...new Uint8Array(reader.result as ArrayBuffer)]);
    reader.readAsArrayBuffer(blob);
  });

/** Fake timeouts only: jsdom's FileReader answers on setImmediate. */
const fakeTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

afterEach(() => vi.useRealTimers());

describe('uploadImage', () => {
  it('rejects 26 MB and non-image types before uploading', async () => {
    const { snackbar, send, uploadImage } = setup();

    const big = new Uint8Array(26 * MB);
    big.set(PNG);
    await expect(uploadImage(file(big, 'huge.png', 'image/png'))).rejects.toMatchObject({ reason: 'too_large' });
    expect(snackbar.message).toBe('Images can be up to 25 MB.');

    snackbar.dismiss();
    await expect(uploadImage(file([...new TextEncoder().encode('just some notes')], 'notes.txt', 'text/plain'))).rejects.toMatchObject({
      reason: 'unsupported_type',
    });
    expect(snackbar.message).toBe(NOT_AN_IMAGE_TEXT);

    // The bytes decide, not the label: an SVG called a PNG is not one the app takes
    snackbar.dismiss();
    const svg = [...new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')];
    await expect(uploadImage(file(svg, 'logo.png', 'image/png'))).rejects.toMatchObject({ reason: 'unsupported_type' });
    expect(snackbar.message).toBe(NOT_AN_IMAGE_TEXT);

    expect(send).not.toHaveBeenCalled();
  });

  it('25 MB exactly is allowed', async () => {
    const { send, uploadImage } = setup();
    const edge = new Uint8Array(IMAGE_MAX_BYTES);
    edge.set(PNG);
    await expect(uploadImage(file(edge, 'edge.png', 'image/png'))).resolves.toEqual(asset());
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends the file as the type its bytes are, under its name, and says "Uploading image…" while it goes', async () => {
    fakeTimers();
    let done!: (a: Asset) => void;
    const { snackbar, send, uploadImage } = setup(() => new Promise<Asset>((resolve) => (done = resolve)));
    // A JPEG with no type (an unknown extension): sent as image/jpeg
    const going = uploadImage(file(JPEG, 'photo.jfif'));
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const [blob, filename] = send.mock.calls[0];
    expect(blob.type).toBe('image/jpeg');
    expect(blob.size).toBe(JPEG.length);
    expect(await bytesOf(blob)).toEqual(JPEG);
    expect(filename).toBe('photo.jfif');

    // A moment in, the snackbar says so, and stays until the upload is done
    await vi.advanceTimersByTimeAsync(1000);
    expect(snackbar.message).toBe(UPLOADING_TEXT);
    expect(UPLOADING_TEXT).toBe('Uploading image…');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(snackbar.message).toBe(UPLOADING_TEXT);

    done(asset({ mime: 'image/jpeg' }));
    await expect(going).resolves.toEqual(asset({ mime: 'image/jpeg' }));
    expect(snackbar.current).toBeNull();
  });

  it('a quick upload shows nothing, and leaves the snackbar that was up alone', async () => {
    fakeTimers();
    const { snackbar, uploadImage } = setup();
    snackbar.show({ text: 'Box deleted', action: { label: 'Undo', run: () => {} } });
    await expect(uploadImage(file(PNG, 'shot.png', 'image/png'))).resolves.toEqual(asset());
    await vi.advanceTimersByTimeAsync(1000);
    expect(snackbar.message).toBe('Box deleted');
  });

  it('two at once: one "Uploading image…", gone when the last is done', async () => {
    fakeTimers();
    const answers: ((a: Asset) => void)[] = [];
    const { snackbar, uploadImage } = setup(() => new Promise<Asset>((resolve) => answers.push(resolve)));
    const first = uploadImage(file(PNG, 'a.png', 'image/png'));
    const second = uploadImage(file(JPEG, 'b.jpg', 'image/jpeg'));
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    await vi.advanceTimersByTimeAsync(1000);
    expect(snackbar.message).toBe(UPLOADING_TEXT);
    answers[0](asset());
    await first;
    expect(snackbar.message).toBe(UPLOADING_TEXT);
    answers[1](asset({ id: '01OTHER' }));
    await second;
    expect(snackbar.current).toBeNull();
  });

  it('the server’s 413 and 415 read as the app’s own checks; any other failure says it didn’t upload', async () => {
    const cases: [unknown, string, string][] = [
      [new ApiError(413, { error: 'too_large' }), TOO_LARGE_TEXT, 'too_large'],
      [new ApiError(415, { error: 'unsupported_type' }), NOT_AN_IMAGE_TEXT, 'unsupported_type'],
      [new ApiError(500, { error: 'unknown' }), FAILED_TEXT, 'failed'],
      [new ApiError(401, { error: 'unauthorized' }), FAILED_TEXT, 'failed'],
      [new TypeError('Failed to fetch'), FAILED_TEXT, 'failed'],
    ];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const [error, text, reason] of cases) {
      const { snackbar, uploadImage } = setup(() => Promise.reject(error));
      await expect(uploadImage(file(PNG, 'shot.png', 'image/png'))).rejects.toMatchObject({ reason });
      expect(snackbar.message).toBe(text);
    }
    expect(FAILED_TEXT).toBe('Couldn’t upload the image. Try again.');
    // Only the failures that aren't the image's own say more, in the console
    expect(warn).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });
});
