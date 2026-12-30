/*! 现场记 metadata.js — lossless JSON metadata for JPEG, PNG and WebP.
 *  The image bitstream is copied byte-for-byte; only a small metadata container
 *  is added/replaced. No canvas, no recompression, no resolution change.
 *
 *  JPEG: COM segment (FF FE) whose UTF-8 payload starts with "FieldNoteJSON:".
 *  PNG : iTXt chunk, keyword "FieldNote", UTF-8 text starts with "FieldNoteJSON:".
 *  WebP: RIFF chunk "FJSN", payload starts with "FieldNoteJSON:".
 */
(function (root) {
  "use strict";

  const PREFIX = "FieldNoteJSON:";
  const encoder = new TextEncoder();
  const fatalDecoder = new TextDecoder("utf-8", { fatal: true });
  const prefixBytes = encoder.encode(PREFIX);
  const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
  const PNG_KEYWORD = "FieldNote";
  const WEBP_JSON_FOURCC = "FJSN";

  function concat(parts) {
    let total = 0;
    for (const part of parts) total += part.length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }

  function asciiBytes(text) {
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0x7f;
    return out;
  }

  function asciiFromBytes(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]);
    return out;
  }

  function matchesAscii(bytes, at, text) {
    if (at < 0 || at + text.length > bytes.length) return false;
    for (let i = 0; i < text.length; i += 1) {
      if (bytes[at + i] !== (text.charCodeAt(i) & 0x7f)) return false;
    }
    return true;
  }

  function startsWithBytes(bytes, start, end, prefix) {
    if (end - start < prefix.length) return false;
    for (let i = 0; i < prefix.length; i += 1) {
      if (bytes[start + i] !== prefix[i]) return false;
    }
    return true;
  }

  function readU32BE(bytes, at) {
    return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
  }

  function readU32LE(bytes, at) {
    return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
  }

  function detectFormat(bytes) {
    if (!bytes || bytes.length < 3) return null;
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
    if (bytes.length >= 8 && PNG_SIGNATURE.every(function (value, i) { return bytes[i] === value; })) return "png";
    if (bytes.length >= 12 && matchesAscii(bytes, 0, "RIFF") && matchesAscii(bytes, 8, "WEBP")) return "webp";
    return null;
  }

  /* ---------- Shared JSON record handling ---------- */

  function buildPayload(fields) {
    if (!fields || typeof fields.location !== "string" || typeof fields.description !== "string") {
      throw new TypeError("location and description are required");
    }
    const location = fields.location.trim();
    const description = fields.description.trim();
    if (!location || !description) throw new TypeError("location and description cannot be empty");
    const savedAt = fields.savedAt instanceof Date ? fields.savedAt : new Date();
    const record = {
      app: "fieldnote",
      version: 1,
      location: location,
      description: description,
      savedAt: savedAt.toISOString()
    };
    return encoder.encode(PREFIX + JSON.stringify(record));
  }

  function parseRecordText(text) {
    if (!text.startsWith(PREFIX)) return { status: "none" };
    let parsed;
    try { parsed = JSON.parse(text.slice(PREFIX.length)); } catch (_) { return { status: "invalid" }; }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { status: "invalid" };
    const data = {};
    let found = 0;
    for (const key of ["location", "description"]) {
      if (typeof parsed[key] === "string" && parsed[key].trim()) {
        data[key] = parsed[key].trim();
        found += 1;
      }
    }
    if (!found) return { status: "invalid" };
    return { status: "ok", data: data };
  }

  /* ---------- JPEG: COM segment ---------- */

  function inspectJpeg(bytes) {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    let pos = 2;
    let sos = -1;
    const payloads = [];
    while (pos < bytes.length) {
      if (bytes[pos] !== 0xff) return null;
      const markerStart = pos;
      while (pos < bytes.length && bytes[pos] === 0xff) pos += 1;
      if (pos >= bytes.length) return null;
      const marker = bytes[pos];
      pos += 1;
      if (marker === 0x00 || marker === 0xd8 || marker === 0xd9) return null;
      if (marker === 0xda) { sos = markerStart; break; }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (pos + 2 > bytes.length) return null;
      const length = (bytes[pos] << 8) | bytes[pos + 1];
      if (length < 2) return null;
      const end = pos + length;
      if (end > bytes.length) return null;
      if (marker === 0xfe) {
        const dataStart = pos + 2;
        if (startsWithBytes(bytes, dataStart, end, prefixBytes)) {
          payloads.push({ start: markerStart, end: end, dataStart: dataStart, dataEnd: end });
        }
      }
      pos = end;
    }
    if (sos < 0) return null;
    return { sos: sos, payloads: payloads };
  }

  function embedJpeg(bytes, payload) {
    const info = inspectJpeg(bytes);
    if (!info) throw new Error("Invalid JPEG structure");
    if (payload.length + 2 > 0xffff) throw new Error("JSON metadata is too large for a JPEG comment segment");
    const comment = new Uint8Array(payload.length + 4);
    comment[0] = 0xff; comment[1] = 0xfe;
    comment[2] = (payload.length + 2) >> 8;
    comment[3] = (payload.length + 2) & 0xff;
    comment.set(payload, 4);
    const parts = [];
    let cursor = 0;
    for (const old of info.payloads) {
      parts.push(bytes.subarray(cursor, old.start));
      cursor = old.end;
    }
    parts.push(bytes.subarray(cursor, info.sos));
    parts.push(comment);
    parts.push(bytes.subarray(info.sos));
    return concat(parts);
  }

  function readJpeg(bytes) {
    const info = inspectJpeg(bytes);
    if (!info) return { status: "none" };
    let invalid = false;
    for (const segment of info.payloads) {
      let text;
      try { text = fatalDecoder.decode(bytes.subarray(segment.dataStart, segment.dataEnd)); }
      catch (_) { invalid = true; continue; }
      const result = parseRecordText(text);
      if (result.status === "ok") return result;
      invalid = true;
    }
    return invalid ? { status: "invalid" } : { status: "none" };
  }

  /* ---------- PNG: iTXt chunk with CRC32 ---------- */

  let crcTable = null;
  function getCrcTable() {
    if (crcTable) return crcTable;
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      crcTable[n] = c >>> 0;
    }
    return crcTable;
  }

  function crc32(bytes, start, end) {
    const table = getCrcTable();
    let crc = 0xffffffff;
    for (let i = start; i < end; i += 1) crc = (crc >>> 8) ^ table[(crc ^ bytes[i]) & 0xff];
    return (crc ^ 0xffffffff) >>> 0;
  }

  function parsePngItxt(data) {
    let zero = 0;
    while (zero < data.length && data[zero] !== 0) zero += 1;
    if (zero === 0 || zero >= data.length) return null;
    const keyword = asciiFromBytes(data.subarray(0, zero));
    let pos = zero + 1;
    if (pos + 2 > data.length) return { keyword: keyword, text: null, compressed: true };
    const compressionFlag = data[pos];
    const compressionMethod = data[pos + 1];
    pos += 2;
    let end = pos;
    while (end < data.length && data[end] !== 0) end += 1;
    if (end >= data.length) return { keyword: keyword, text: null, compressed: true };
    pos = end + 1;
    end = pos;
    while (end < data.length && data[end] !== 0) end += 1;
    if (end >= data.length) return { keyword: keyword, text: null, compressed: true };
    pos = end + 1;
    if (compressionFlag !== 0 || compressionMethod !== 0) return { keyword: keyword, text: null, compressed: true };
    try { return { keyword: keyword, text: fatalDecoder.decode(data.subarray(pos)), compressed: false }; }
    catch (_) { return { keyword: keyword, text: null, compressed: false, invalid: true }; }
  }

  function inspectPng(bytes) {
    if (bytes.length < 8 || !PNG_SIGNATURE.every(function (value, i) { return bytes[i] === value; })) return null;
    let pos = 8;
    let iend = -1;
    const payloadChunks = [];
    while (pos + 12 <= bytes.length) {
      const length = readU32BE(bytes, pos);
      if (length > 0x7fffffff) return null;
      const dataStart = pos + 8;
      const dataEnd = dataStart + length;
      const end = dataEnd + 4;
      if (end > bytes.length) return null;
      if (matchesAscii(bytes, pos + 4, "iTXt")) {
        const info = parsePngItxt(bytes.subarray(dataStart, dataEnd));
        if (info && info.keyword === PNG_KEYWORD) {
          payloadChunks.push({
            start: pos,
            end: end,
            text: info.text,
            compressed: info.compressed,
            invalidText: !!info.invalid
          });
        }
      }
      if (matchesAscii(bytes, pos + 4, "IEND")) { iend = pos; break; }
      pos = end;
    }
    if (iend < 0) return null;
    return { iend: iend, payloadChunks: payloadChunks };
  }

  function makePngChunk(type, data) {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length, false);
    out.set(asciiBytes(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length), false);
    return out;
  }

  function makeItxtData(payload) {
    const keyword = asciiBytes(PNG_KEYWORD);
    const data = new Uint8Array(keyword.length + 5 + payload.length);
    data.set(keyword, 0);
    let pos = keyword.length;
    data[pos] = 0; pos += 1;       // keyword terminator
    data[pos] = 0; pos += 1;       // compression flag = uncompressed
    data[pos] = 0; pos += 1;       // compression method
    data[pos] = 0; pos += 1;       // empty language tag
    data[pos] = 0; pos += 1;       // empty translated keyword
    data.set(payload, pos);
    return data;
  }

  function embedPng(bytes, payload) {
    const info = inspectPng(bytes);
    if (!info) throw new Error("Invalid PNG structure");
    const chunk = makePngChunk("iTXt", makeItxtData(payload));
    const parts = [];
    let cursor = 0;
    for (const old of info.payloadChunks) {
      parts.push(bytes.subarray(cursor, old.start));
      cursor = old.end;
    }
    parts.push(bytes.subarray(cursor, info.iend));
    parts.push(chunk);
    parts.push(bytes.subarray(info.iend));
    return concat(parts);
  }

  function readPng(bytes) {
    const info = inspectPng(bytes);
    if (!info) return { status: "none" };
    let invalid = false;
    for (const chunk of info.payloadChunks) {
      if (chunk.compressed || typeof chunk.text !== "string") { invalid = true; continue; }
      const result = parseRecordText(chunk.text);
      if (result.status === "ok") return result;
      if (result.status === "invalid") invalid = true;
    }
    return invalid ? { status: "invalid" } : { status: "none" };
  }

  /* ---------- WebP: extra RIFF chunk ---------- */

  function inspectWebp(bytes) {
    if (bytes.length < 12 || !matchesAscii(bytes, 0, "RIFF") || !matchesAscii(bytes, 8, "WEBP")) return null;
    const riffSize = readU32LE(bytes, 4);
    const end = 8 + riffSize;
    if (end < 12 || end > bytes.length) return null;
    let pos = 12;
    const payloads = [];
    while (pos + 8 <= end) {
      const size = readU32LE(bytes, pos + 4);
      const dataStart = pos + 8;
      const dataEnd = dataStart + size;
      const endWithPad = dataEnd + (size & 1);
      if (dataEnd > end || endWithPad > end) return null;
      if (matchesAscii(bytes, pos, WEBP_JSON_FOURCC) && startsWithBytes(bytes, dataStart, dataEnd, prefixBytes)) {
        payloads.push({ start: pos, end: endWithPad, dataStart: dataStart, dataEnd: dataEnd });
      }
      pos = endWithPad;
    }
    if (pos !== end) return null;
    return { end: end, payloads: payloads };
  }

  function makeRiffChunk(type, payload) {
    const out = new Uint8Array(8 + payload.length + (payload.length & 1));
    out.set(asciiBytes(type), 0);
    new DataView(out.buffer).setUint32(4, payload.length, true);
    out.set(payload, 8);
    return out;
  }

  function embedWebp(bytes, payload) {
    const info = inspectWebp(bytes);
    if (!info) throw new Error("Invalid WebP structure");
    const newChunk = makeRiffChunk(WEBP_JSON_FOURCC, payload);
    const parts = [];
    let cursor = 12;
    for (const old of info.payloads) {
      parts.push(bytes.subarray(cursor, old.start));
      cursor = old.end;
    }
    parts.push(bytes.subarray(cursor, info.end));
    parts.push(newChunk);
    const body = concat(parts);
    const head = new Uint8Array(12);
    head.set(asciiBytes("RIFF"), 0);
    new DataView(head.buffer).setUint32(4, body.length + 4, true);
    head.set(asciiBytes("WEBP"), 8);
    return concat([head, body, bytes.subarray(info.end)]);
  }

  function readWebp(bytes) {
    const info = inspectWebp(bytes);
    if (!info) return { status: "none" };
    let invalid = false;
    for (const chunk of info.payloads) {
      let result;
      try { result = parseRecordText(fatalDecoder.decode(bytes.subarray(chunk.dataStart, chunk.dataEnd))); }
      catch (_) { invalid = true; continue; }
      if (result.status === "ok") return result;
      invalid = true;
    }
    return invalid ? { status: "invalid" } : { status: "none" };
  }

  /* ---------- Public API ---------- */

  function embed(bytes, format, fields) {
    const payload = buildPayload(fields);
    let out;
    if (format === "jpeg") out = embedJpeg(bytes, payload);
    else if (format === "png") out = embedPng(bytes, payload);
    else if (format === "webp") out = embedWebp(bytes, payload);
    else throw new TypeError("Unsupported image format");
    const check = read(out, format);
    if (check.status !== "ok") throw new Error("Metadata verification failed");
    return out;
  }

  function read(bytes, format) {
    if (!bytes || !format) return { status: "none" };
    if (format === "jpeg") return readJpeg(bytes);
    if (format === "png") return readPng(bytes);
    if (format === "webp") return readWebp(bytes);
    return { status: "none" };
  }

  const api = { PREFIX: PREFIX, detectFormat: detectFormat, embed: embed, read: read };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FieldNoteMeta = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
