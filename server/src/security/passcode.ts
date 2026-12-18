/**
 * Passcode hashing and verification using scrypt
 */

import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';

// Typed wrapper for scrypt to avoid incorrect promisify types
function scryptAsync(
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: { N: number; r: number; p: number }
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SALT_LENGTH = 16;
const KEY_LENGTH = 64;

/**
 * Hash a passcode using scrypt
 * Format: scrypt$16384$8$1$<saltB64>$<hashB64>
 */
export async function hashPasscode(passcode: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const hash = await scryptAsync(passcode, salt, KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });

  const saltB64 = salt.toString('base64');
  const hashB64 = hash.toString('base64');

  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${saltB64}$${hashB64}`;
}

/**
 * Verify a passcode against a stored hash
 * Uses timing-safe comparison
 */
export async function verifyPasscode(passcode: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false;
  }

  const n = parseInt(parts[1], 10);
  const r = parseInt(parts[2], 10);
  const p = parseInt(parts[3], 10);
  const salt = Buffer.from(parts[4], 'base64');
  const storedHash = Buffer.from(parts[5], 'base64');

  if (isNaN(n) || isNaN(r) || isNaN(p)) {
    return false;
  }

  try {
    const hash = await scryptAsync(passcode, salt, KEY_LENGTH, { N: n, r, p });

    // Guard against length mismatch for timing-safe compare
    if (hash.length !== storedHash.length) {
      return false;
    }

    return timingSafeEqual(hash, storedHash);
  } catch {
    return false;
  }
}
