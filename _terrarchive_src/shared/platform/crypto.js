import { sha256 } from '@noble/hashes/sha256';
import { hmac } from '@noble/hashes/hmac';
import { Buffer } from './buffer.js';

// Only the SHA-256 operations used by the shared corpus protocol are exposed.
function digestAdapter(hash) {
  return {
    update(value, encoding = 'utf8') {
      hash.update(typeof value === 'string' ? Buffer.from(value, encoding) : value);
      return this;
    },
    digest(encoding) {
      const bytes = Buffer.from(hash.digest());
      return encoding ? bytes.toString(encoding) : bytes;
    },
  };
}
export function createHash(algorithm) {
  if (algorithm !== 'sha256') throw new Error('Unsupported corpus hash');
  return digestAdapter(sha256.create());
}
export function createHmac(algorithm, key) {
  if (algorithm !== 'sha256') throw new Error('Unsupported corpus HMAC');
  return digestAdapter(hmac.create(sha256, key));
}
export function randomBytes(size) {
  return Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(size)));
}
export function timingSafeEqual(left, right) {
  if (left.length !== right.length) throw new Error('Digest lengths differ');
  let difference = 0;
  for (let i = 0; i < left.length; i += 1) difference |= left[i] ^ right[i];
  return difference === 0;
}
