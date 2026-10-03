import { deflateSync, Inflate } from 'fflate';
import { Buffer } from './buffer.js';

export function deflateRawSync(bytes, options) {
  return Buffer.from(deflateSync(bytes, options));
}
export function inflateRawSync(bytes, { maxOutputLength = 262144 } = {}) {
  const chunks = [];
  let length = 0;
  const inflater = new Inflate((chunk) => {
    length += chunk.length;
    if (length > maxOutputLength) throw new Error('Cursor decompression exceeds limit');
    chunks.push(chunk);
  });
  // Bound each inflate allocation as well as the accumulated output.
  for (let offset = 0; offset < bytes.length; offset += 128) {
    inflater.push(bytes.subarray(offset, offset + 128), offset + 128 >= bytes.length);
  }
  if (!bytes.length) inflater.push(bytes, true);
  return Buffer.concat(chunks, length);
}
