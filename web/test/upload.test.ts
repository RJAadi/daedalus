import { afterEach, describe, expect, it, vi } from 'vitest';
import { IMAGE_MAX_BYTES, type Asset } from '@daedalus/shared';
import { createUploader, FAILED_TEXT, pickImage, NOT_AN_IMAGE_TEXT, TOO_LARGE_TEXT, UNREADABLE_TEXT, UPLOADING_TEXT } from '../src/image/upload.ts';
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

const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
/** A PNG chunk (the CRC left as zeros: nothing here decodes the pixels). */
const chunk = (type: string, data: number[]) => [...u32(data.length), ...[...type].map((c) => c.charCodeAt(0)), ...data, 0, 0, 0, 0];
/** A PNG's leading chunks: its header (w × h), pHYs at these pixels per metre (none: no pHYs), and a little more. */
const pngAt = (w: number, h: number, perMetre: number | null) => [
  ...PNG.slice(0, 8),
  ...chunk('IHDR', [...u32(w), ...u32(h), 8, 6, 0, 0, 0]),
  ...chunk('iCCP', new Array(2000).fill(7)),
  ...(perMetre === null ? [] : chunk('pHYs', [...u32(perMetre), ...u32(perMetre), 1])),
  ...chunk('IDAT', [0x78, 0x9c, 0x63, 0, 0, 0, 0, 1]),
];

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
    await expect(uploadImage(file(edge, 'edge.png', 'image/png'))).resolves.toEqual({ asset: asset(), displayWidth: null });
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
    await expect(going).resolves.toEqual({ asset: asset({ mime: 'image/jpeg' }), displayWidth: null });
    expect(snackbar.current).toBeNull();
  });

  it('a quick upload shows nothing, and leaves the snackbar that was up alone', async () => {
    fakeTimers();
    const { snackbar, uploadImage } = setup();
    snackbar.show({ text: 'Box deleted', action: { label: 'Undo', run: () => {} } });
    await expect(uploadImage(file(PNG, 'shot.png', 'image/png'))).resolves.toEqual({ asset: asset(), displayWidth: null });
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

  it('a session that ended while it went says nothing: Login is up', async () => {
    const { snackbar, uploadImage } = setup(() => Promise.reject(new ApiError(401, { error: 'unauthorized' })));
    snackbar.show({ text: 'Box deleted' });
    await expect(uploadImage(file(PNG, 'shot.png', 'image/png'))).rejects.toMatchObject({ name: 'UploadFailed', reason: 'failed' });
    expect(snackbar.message).toBe('Box deleted');
  });

  it('one of two failing says so, then "Uploading image…" comes back while the other still goes', async () => {
    fakeTimers();
    const answers: { resolve: (a: Asset) => void; reject: (e: unknown) => void }[] = [];
    const { snackbar, uploadImage } = setup(() => new Promise<Asset>((resolve, reject) => answers.push({ resolve, reject })));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const first = uploadImage(file(PNG, 'a.png', 'image/png'));
    const second = uploadImage(file(JPEG, 'b.jpg', 'image/jpeg'));
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    await vi.advanceTimersByTimeAsync(1000);
    expect(snackbar.message).toBe(UPLOADING_TEXT);

    answers[0].reject(new TypeError('Failed to fetch'));
    await expect(first).rejects.toMatchObject({ reason: 'failed' });
    expect(snackbar.message).toBe(FAILED_TEXT);
    // Its time runs out (or it is dismissed): the other is still going, and says so
    await vi.advanceTimersByTimeAsync(6000);
    expect(snackbar.message).toBe(UPLOADING_TEXT);

    answers[1].resolve(asset({ id: '01OTHER' }));
    await second;
    expect(snackbar.current).toBeNull();
    warn.mockRestore();
  });

  it('a refusal said in the moment before the notice keeps its time; the notice follows it', async () => {
    fakeTimers();
    let done!: (a: Asset) => void;
    const { snackbar, uploadImage } = setup(() => new Promise<Asset>((resolve) => (done = resolve)));
    const going = uploadImage(file(PNG, 'a.png', 'image/png'));
    await vi.waitFor(() => expect(done).toBeTypeOf('function'));
    await vi.advanceTimersByTimeAsync(100);
    await expect(uploadImage(file(new Uint8Array(IMAGE_MAX_BYTES + 1), 'big.png', 'image/png'))).rejects.toMatchObject({ reason: 'too_large' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(snackbar.message).toBe(TOO_LARGE_TEXT);
    snackbar.dismiss(snackbar.current!.id);
    expect(snackbar.message).toBe(UPLOADING_TEXT);
    done(asset());
    await going;
    expect(snackbar.current).toBeNull();
  });

  it('a refusal just before an upload starts (two files dropped) isn’t covered by its notice', async () => {
    fakeTimers();
    let done!: (a: Asset) => void;
    const { snackbar, uploadImage } = setup(() => new Promise<Asset>((resolve) => (done = resolve)));
    await expect(uploadImage(file(new Uint8Array(IMAGE_MAX_BYTES + 1), 'big.png', 'image/png'))).rejects.toMatchObject({ reason: 'too_large' });
    const going = uploadImage(file(PNG, 'a.png', 'image/png'));
    await vi.waitFor(() => expect(done).toBeTypeOf('function'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(snackbar.message).toBe(TOO_LARGE_TEXT);
    await vi.advanceTimersByTimeAsync(6000);
    expect(snackbar.message).toBe(UPLOADING_TEXT);
    done(asset());
    await going;
    expect(snackbar.current).toBeNull();
  });

  it('a file that can’t be read (a folder, or one gone since it was dropped) is refused and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { snackbar, send, uploadImage } = setup();
    for (const name of ['NotReadableError', 'NotFoundError']) {
      snackbar.dismiss();
      const unreadable = Object.assign(file(PNG, 'Screenshots', ''), {
        slice: () => ({ arrayBuffer: () => Promise.reject(new DOMException('The file could not be read', name)) }) as unknown as Blob,
      });
      await expect(uploadImage(unreadable)).rejects.toMatchObject({ reason: 'unreadable' });
      expect(snackbar.message).toBe(UNREADABLE_TEXT);
    }
    expect(UNREADABLE_TEXT).toBe('Couldn’t read the file.');
    expect(send).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();

    // Nothing was left running: the next upload is as any (quick: no notice)
    snackbar.dismiss();
    fakeTimers();
    await expect(uploadImage(file(PNG, 'shot.png', 'image/png'))).resolves.toEqual({ asset: asset(), displayWidth: null });
    await vi.advanceTimersByTimeAsync(1000);
    expect(snackbar.current).toBeNull();
  });

  it('a 144 DPI PNG (a Retina screenshot) goes in at half its width, 216 DPI at a third; others at their own', async () => {
    const { send, uploadImage } = setup();
    const cases: [number | null, number | null][] = [
      [5669, 1512],
      [8504, 1008],
      [2835, null],
      [3780, null],
      [null, null],
    ];
    for (const [perMetre, width] of cases) {
      await expect(uploadImage(file(pngAt(3024, 1964, perMetre), 'shot.png'))).resolves.toEqual({ asset: asset(), displayWidth: width });
    }
    // A JPEG keeps its own, whatever it says of itself
    await expect(uploadImage(file(JPEG, 'photo.jpg'))).resolves.toMatchObject({ displayWidth: null });
    expect(send).toHaveBeenCalledTimes(6);
  });

  it('the server’s 413 and 415 read as the app’s own checks; any other failure says it didn’t upload', async () => {
    const cases: [unknown, string, string][] = [
      [new ApiError(413, { error: 'too_large' }), TOO_LARGE_TEXT, 'too_large'],
      [new ApiError(415, { error: 'unsupported_type' }), NOT_AN_IMAGE_TEXT, 'unsupported_type'],
      [new ApiError(500, { error: 'unknown' }), FAILED_TEXT, 'failed'],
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
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});

describe('pickImage', () => {
  const inputs = () => Array.from(document.querySelectorAll<HTMLInputElement>('input[type=file]'));

  it('asks for one PNG, JPEG, GIF or WebP; the file picked, or null when cancelled; the picker goes either way', async () => {
    const picking = pickImage();
    const [input] = inputs();
    expect(input.accept).toBe('image/png,image/jpeg,image/gif,image/webp');
    expect(input.multiple).toBe(false);
    const picked = file(PNG, 'shot.png', 'image/png');
    Object.defineProperty(input, 'files', { value: [picked] });
    input.dispatchEvent(new Event('change'));
    await expect(picking).resolves.toBe(picked);
    expect(inputs()).toHaveLength(0);

    const cancelled = pickImage();
    inputs()[0].dispatchEvent(new Event('cancel'));
    await expect(cancelled).resolves.toBeNull();
    expect(inputs()).toHaveLength(0);
  });

  it('a pick the browser never closed is ended, as cancelled, by the next', async () => {
    const first = pickImage();
    const second = pickImage();
    await expect(first).resolves.toBeNull();
    expect(inputs()).toHaveLength(1);
    inputs()[0].dispatchEvent(new Event('cancel'));
    await expect(second).resolves.toBeNull();
  });
});
