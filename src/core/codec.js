// Share codes (GDD 11.2): WF1-<kind>-<payload>-<crc4>. kind: S save, C course, G ghost, P photo.
// New codes use the WINDFALL prefix 'WF1'. 'TW1' (the engine's earlier prefix) is still accepted when decoding,
// so codes copied from older builds keep working. The crc covers only the body, so both prefixes decode the same.
export const CODE_PREFIX = 'WF1';
export const LEGACY_CODE_PREFIXES = ['TW1'];
/** Matches the start of any accepted code (case-insensitive). m[1] = prefix, m[2] = kind. */
export const CODE_HEAD_RE = /^(WF1|TW1)-([SCGP])-/i;
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function toB64url(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(str) {
  const s = str.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipeBytes(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

export async function encodeCode(kind, obj) {
  const json = new TextEncoder().encode(JSON.stringify(obj));
  let payload, flag;
  if (typeof CompressionStream !== 'undefined') {
    try { payload = await pipeBytes(json, new CompressionStream('deflate-raw')); flag = 'z'; } catch (_) { payload = null; }
  }
  if (!payload) { payload = json; flag = 'j'; }
  const body = flag + toB64url(payload);
  const crc = crc32(new TextEncoder().encode(body)).toString(16).padStart(8, '0').slice(0, 4);
  return `${CODE_PREFIX}-${kind}-${body}-${crc}`;
}

/** Returns {kind, data} or throws Error with a Korean message. */
export async function decodeCode(code) {
  const c = String(code).trim().replace(/\s+/g, '').replace(CODE_HEAD_RE, (_, p, k) => `${p.toUpperCase()}-${k.toUpperCase()}-`);
  const m = c.match(/^(?:WF1|TW1)-([SCGP])-([zj][A-Za-z0-9_-]+)-([0-9a-f]{4})$/);
  if (!m) throw new Error('코드 형식이 맞지 않는다.');
  const [, kind, body, crc] = m;
  const calc = crc32(new TextEncoder().encode(body)).toString(16).padStart(8, '0').slice(0, 4);
  if (calc !== crc) throw new Error('코드가 손상되었다. 다시 복사할 것.');
  let bytes = fromB64url(body.slice(1));
  if (body[0] === 'z') {
    if (typeof DecompressionStream === 'undefined') throw new Error('이 브라우저에서는 압축 코드를 열 수 없다.');
    bytes = await pipeBytes(bytes, new DecompressionStream('deflate-raw'));
  }
  return { kind, data: JSON.parse(new TextDecoder().decode(bytes)) };
}
