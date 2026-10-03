import { Buffer as NativeBuffer } from 'buffer';
const prototype = Object.create(NativeBuffer.prototype);
prototype.toString = function (encoding, ...args) {
  const value = NativeBuffer.prototype.toString.call(this, encoding === 'base64url' ? 'base64' : encoding, ...args);
  return encoding === 'base64url' ? value.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '') : value;
};
prototype.subarray = function (...args) { return wrap(NativeBuffer.prototype.subarray.apply(this, args)); };
function wrap(value) { return Object.setPrototypeOf(value, prototype); }
export const Buffer = {
  from(value, encoding, ...args) {
    return wrap(NativeBuffer.from(value, encoding === 'base64url' ? 'base64' : encoding, ...args));
  },
  alloc(...args) { return wrap(NativeBuffer.alloc(...args)); },
  concat(...args) { return wrap(NativeBuffer.concat(...args)); },
};
