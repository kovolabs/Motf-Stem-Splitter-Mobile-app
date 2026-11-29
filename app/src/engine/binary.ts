/** Small binary helpers used for model hashing and WAV export. */

const BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const BASE64_LOOKUP = (() => {
  const lookup = new Int16Array(128).fill(-1);
  for (let i = 0; i < BASE64_CHARS.length; i += 1) {
    lookup[BASE64_CHARS.charCodeAt(i)] = i;
  }
  return lookup;
})();

export function base64ToBytes(input: string): Uint8Array {
  let outLength = 0;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code < 128 && BASE64_LOOKUP[code] >= 0) {
      outLength += 1;
    }
  }
  const fullGroups = Math.floor(outLength / 4);
  let byteLength = fullGroups * 3;
  const remainder = outLength % 4;
  if (remainder === 2) byteLength += 1;
  if (remainder === 3) byteLength += 2;

  const bytes = new Uint8Array(byteLength);
  let buffer = 0;
  let bits = 0;
  let cursor = 0;

  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code === 61) break;
    if (code >= 128) continue;
    const value = BASE64_LOOKUP[code];
    if (value < 0) continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[cursor] = (buffer >>> bits) & 0xff;
      cursor += 1;
    }
  }
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array, chunkSize = 0x8000): string {
  // Base64 is defined over 3-byte groups. Chunk boundaries must stay on a
  // group boundary or the concatenated output would contain internal padding.
  const alignedChunkSize = chunkSize - (chunkSize % 3) || 3;
  let out = '';
  for (let start = 0; start < bytes.length; start += alignedChunkSize) {
    const end = Math.min(start + alignedChunkSize, bytes.length);
    let chunk = '';
    for (let i = start; i < end; i += 3) {
      const b0 = bytes[i];
      const b1 = i + 1 < end ? bytes[i + 1] : -1;
      const b2 = i + 2 < end ? bytes[i + 2] : -1;
      const triplet = (b0 << 16) | ((b1 >= 0 ? b1 : 0) << 8) | (b2 >= 0 ? b2 : 0);
      chunk += BASE64_CHARS[(triplet >>> 18) & 63];
      chunk += BASE64_CHARS[(triplet >>> 12) & 63];
      chunk += b1 >= 0 ? BASE64_CHARS[(triplet >>> 6) & 63] : '=';
      chunk += b2 >= 0 ? BASE64_CHARS[triplet & 63] : '=';
    }
    out += chunk;
  }
  return out;
}

export function hexFromBytes(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}
