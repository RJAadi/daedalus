/**
 * A small zip writer and reader for backups. Entries are stored or deflated
 * (methods 0 and 8), names are UTF-8, and sizes and offsets are 32-bit: no
 * ZIP64, so an archive holds fewer than 65,535 entries and stays under 4 GB.
 *
 * The writer writes each entry to a file descriptor as it is added. The reader
 * reads the central directory, then one entry at a time, from a buffer or a
 * file; neither holds a whole archive in memory. Every entry is checked
 * against its declared size and CRC-32.
 */

import { closeSync, fstatSync, openSync, readSync, writeSync } from 'node:fs';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

/** The bytes aren't a zip this reader can read, or an entry is damaged. */
export class ZipFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipFormatError';
  }
}

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const END_SIG = 0x06054b50;
const LOCAL_SIZE = 30;
const CENTRAL_SIZE = 46;
const END_SIZE = 22;
const FLAG_ENCRYPTED = 0x0001;
const FLAG_UTF8 = 0x0800;
const VERSION = 20; // 2.0: deflate
const MAX32 = 0xffffffff;
const MAX16 = 0xffff;

/** MS-DOS time and date fields for `ms` (UTC; the format has no zone). */
function dosDateTime(ms: number): { time: number; date: number } {
  const d = new Date(ms);
  const year = Math.min(Math.max(d.getUTCFullYear(), 1980), 2107);
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}

export class ZipWriter {
  private offset = 0;
  private count = 0;
  private readonly central: Buffer[] = [];
  private readonly stamp: { time: number; date: number };

  /** Writes to `fd` (opened for writing, at its start); entries are dated `mtime` (epoch ms). */
  constructor(
    private readonly fd: number,
    mtime: number
  ) {
    this.stamp = dosDateTime(mtime);
  }

  /** Adds an entry. With `deflate` it is compressed when that makes it smaller, else stored. */
  add(name: string, data: Uint8Array, deflate = false): void {
    const nameBytes = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    let method = 0;
    let body: Uint8Array = data;
    if (deflate) {
      const packed = deflateRawSync(data);
      if (packed.length < data.length) {
        method = 8;
        body = packed;
      }
    }
    if (this.count + 1 >= MAX16 || data.length > MAX32 || this.offset + LOCAL_SIZE + nameBytes.length + body.length > MAX32) {
      throw new Error('The backup is too large for a zip file (4 GB or 65,535 entries)');
    }

    const local = Buffer.alloc(LOCAL_SIZE);
    local.writeUInt32LE(LOCAL_SIG, 0);
    local.writeUInt16LE(VERSION, 4);
    local.writeUInt16LE(FLAG_UTF8, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(this.stamp.time, 10);
    local.writeUInt16LE(this.stamp.date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);

    const header = Buffer.alloc(CENTRAL_SIZE);
    header.writeUInt32LE(CENTRAL_SIG, 0);
    header.writeUInt16LE(VERSION, 4); // made by: MS-DOS, 2.0
    header.writeUInt16LE(VERSION, 6);
    header.writeUInt16LE(FLAG_UTF8, 8);
    header.writeUInt16LE(method, 10);
    header.writeUInt16LE(this.stamp.time, 12);
    header.writeUInt16LE(this.stamp.date, 14);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(body.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(nameBytes.length, 28);
    header.writeUInt32LE(this.offset, 42); // extra, comment, disk and attributes stay 0
    this.central.push(header, nameBytes);

    this.write(local);
    this.write(nameBytes);
    this.write(body);
    this.count++;
  }

  /** Writes the central directory and the end record. The caller closes the descriptor. */
  finish(): void {
    const start = this.offset;
    for (const part of this.central) this.write(part);
    const size = this.offset - start;
    if (this.offset > MAX32) throw new Error('The backup is too large for a zip file (4 GB or 65,535 entries)');
    const end = Buffer.alloc(END_SIZE);
    end.writeUInt32LE(END_SIG, 0);
    end.writeUInt16LE(this.count, 8);
    end.writeUInt16LE(this.count, 10);
    end.writeUInt32LE(size, 12);
    end.writeUInt32LE(start, 16);
    this.write(end);
  }

  private write(bytes: Uint8Array): void {
    for (let done = 0; done < bytes.length; ) done += writeSync(this.fd, bytes, done, bytes.length - done);
    this.offset += bytes.length;
  }
}

export interface ZipEntry {
  name: string;
  flags: number;
  method: number;
  crc: number;
  compressedSize: number;
  /** The declared uncompressed size; reading checks it. */
  size: number;
  /** Where the entry's local header starts. */
  offset: number;
}

interface Source {
  readonly size: number;
  read(position: number, length: number): Buffer;
  close(): void;
}

function bufferSource(bytes: Uint8Array): Source {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    size: buf.length,
    read: (position, length) => {
      if (position < 0 || position + length > buf.length) throw new ZipFormatError('The zip file is truncated');
      return buf.subarray(position, position + length);
    },
    close() {},
  };
}

function fileSource(path: string): Source {
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    return {
      size,
      read(position, length) {
        if (position < 0 || position + length > size) throw new ZipFormatError('The zip file is truncated');
        const out = Buffer.allocUnsafe(length);
        for (let got = 0; got < length; ) {
          const n = readSync(fd, out, got, length - got, position + got);
          if (n === 0) throw new ZipFormatError('The zip file is truncated');
          got += n;
        }
        return out;
      },
      close: () => closeSync(fd),
    };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

export class ZipReader {
  private constructor(
    private readonly source: Source,
    readonly entries: ZipEntry[],
    /** Where the central directory starts: entry data lies before it. */
    private readonly directoryStart: number
  ) {}

  /** Opens a zip held in `zip` (bytes) or in the file at `zip` (a path). Close it when done. */
  static open(zip: Uint8Array | string): ZipReader {
    const source = typeof zip === 'string' ? fileSource(zip) : bufferSource(zip);
    try {
      const { entries, directoryStart } = readDirectory(source);
      return new ZipReader(source, entries, directoryStart);
    } catch (error) {
      source.close();
      throw error;
    }
  }

  /**
   * The bytes of `entry`, at most `maxSize` of them. Throws ZipFormatError for
   * an encrypted entry, an unknown method, a size over `maxSize`, or data
   * that doesn't match the declared size or CRC-32.
   */
  read(entry: ZipEntry, maxSize: number): Buffer {
    const label = JSON.stringify(entry.name);
    if (entry.flags & FLAG_ENCRYPTED) throw new ZipFormatError(`${label} is encrypted`);
    if (entry.method !== 0 && entry.method !== 8) throw new ZipFormatError(`${label} uses an unsupported compression method`);
    if (entry.size > maxSize) throw new ZipFormatError(`${label} is too large`);

    const local = this.source.read(entry.offset, LOCAL_SIZE);
    if (local.readUInt32LE(0) !== LOCAL_SIG) throw new ZipFormatError(`${label} has no local header`);
    const start = entry.offset + LOCAL_SIZE + local.readUInt16LE(26) + local.readUInt16LE(28);
    if (start + entry.compressedSize > this.directoryStart) throw new ZipFormatError(`${label} runs past its data`);
    const raw = this.source.read(start, entry.compressedSize);

    let data: Buffer;
    if (entry.method === 0) {
      if (entry.compressedSize !== entry.size) throw new ZipFormatError(`${label} has inconsistent sizes`);
      data = raw;
    } else {
      try {
        data = inflateRawSync(raw, { maxOutputLength: Math.max(1, entry.size) });
      } catch {
        throw new ZipFormatError(`${label} is damaged`);
      }
      if (data.length !== entry.size) throw new ZipFormatError(`${label} is damaged`);
    }
    if (crc32(data) !== entry.crc) throw new ZipFormatError(`${label} is damaged (CRC mismatch)`);
    return data;
  }

  close(): void {
    this.source.close();
  }
}

function readDirectory(source: Source): { entries: ZipEntry[]; directoryStart: number } {
  // The end record sits at the very end, after a comment of up to 65,535 bytes.
  const tailLength = Math.min(source.size, END_SIZE + MAX16);
  if (tailLength < END_SIZE) throw new ZipFormatError('Not a zip file');
  const tailStart = source.size - tailLength;
  const tail = source.read(tailStart, tailLength);
  let at = -1;
  for (let i = tail.length - END_SIZE; i >= 0; i--) {
    if (tail.readUInt32LE(i) === END_SIG && tail.readUInt16LE(i + 20) === tail.length - i - END_SIZE) {
      at = i;
      break;
    }
  }
  if (at === -1) throw new ZipFormatError('Not a zip file');

  const disk = tail.readUInt16LE(at + 4);
  const directoryDisk = tail.readUInt16LE(at + 6);
  const onDisk = tail.readUInt16LE(at + 8);
  const total = tail.readUInt16LE(at + 10);
  const directorySize = tail.readUInt32LE(at + 12);
  const directoryStart = tail.readUInt32LE(at + 16);
  if (total === MAX16 || directorySize === MAX32 || directoryStart === MAX32) {
    throw new ZipFormatError('ZIP64 archives are not supported');
  }
  if (disk !== 0 || directoryDisk !== 0 || onDisk !== total) throw new ZipFormatError('Split zip archives are not supported');
  if (directoryStart + directorySize > tailStart + at) throw new ZipFormatError('The zip directory is damaged');

  const dir = source.read(directoryStart, directorySize);
  const entries: ZipEntry[] = [];
  let p = 0;
  for (let n = 0; n < total; n++) {
    if (p + CENTRAL_SIZE > dir.length || dir.readUInt32LE(p) !== CENTRAL_SIG) {
      throw new ZipFormatError('The zip directory is damaged');
    }
    const nameLength = dir.readUInt16LE(p + 28);
    const next = p + CENTRAL_SIZE + nameLength + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32);
    if (next > dir.length) throw new ZipFormatError('The zip directory is damaged');
    let name: string;
    try {
      name = utf8.decode(dir.subarray(p + CENTRAL_SIZE, p + CENTRAL_SIZE + nameLength));
    } catch {
      throw new ZipFormatError('An entry name is not UTF-8');
    }
    const entry: ZipEntry = {
      name,
      flags: dir.readUInt16LE(p + 8),
      method: dir.readUInt16LE(p + 10),
      crc: dir.readUInt32LE(p + 16),
      compressedSize: dir.readUInt32LE(p + 20),
      size: dir.readUInt32LE(p + 24),
      offset: dir.readUInt32LE(p + 42),
    };
    if (entry.compressedSize === MAX32 || entry.size === MAX32 || entry.offset === MAX32) {
      throw new ZipFormatError('ZIP64 archives are not supported');
    }
    entries.push(entry);
    p = next;
  }

  // Entries that share bytes (a classic zip bomb) would decompress the same data many times.
  const byOffset = [...entries].sort((a, b) => a.offset - b.offset);
  for (let i = 1; i < byOffset.length; i++) {
    const before = byOffset[i - 1];
    if (byOffset[i].offset < before.offset + LOCAL_SIZE + before.compressedSize) {
      throw new ZipFormatError('Zip entries overlap');
    }
  }
  return { entries, directoryStart };
}
