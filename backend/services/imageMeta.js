// Removes hidden metadata (EXIF with GPS location, XMP, IPTC, comments) from a JPEG.
// Only the rotation (EXIF orientation) is kept, so phone photos still show the right way up.
// Returns a new Buffer, or null when the file is not a JPEG we can read.

const DROP = new Set([0xe1, 0xed, 0xfe]);   // APP1 (EXIF/XMP), APP13 (IPTC), COM

function readOrientation(seg) {
  // seg = APP1 payload after the 2 length bytes: "Exif\0\0" + TIFF
  if (seg.length < 14 || seg.toString('latin1', 0, 6) !== 'Exif\0\0') return null;
  const t = seg.subarray(6);
  const le = t.toString('latin1', 0, 2) === 'II';
  if (!le && t.toString('latin1', 0, 2) !== 'MM') return null;
  const u16 = (o) => (o + 2 <= t.length ? (le ? t.readUInt16LE(o) : t.readUInt16BE(o)) : null);
  const u32 = (o) => (o + 4 <= t.length ? (le ? t.readUInt32LE(o) : t.readUInt32BE(o)) : null);
  const ifd = u32(4);
  const n = ifd === null ? null : u16(ifd);
  if (n === null) return null;
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (u16(e) === 0x0112) { const v = u16(e + 8); return v >= 1 && v <= 8 ? v : null; }
  }
  return null;
}

// A tiny EXIF block holding only the orientation tag
function orientationSegment(v) {
  const tiff = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, v, 0, 0, 0, 0, 0, 0]);
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

function stripJpegMetadata(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  const keep = [];
  let orientation = null, pos = 2;
  while (pos < buf.length) {
    if (buf[pos] !== 0xff) return null;
    while (pos < buf.length && buf[pos] === 0xff) pos++;     // fill bytes
    if (pos >= buf.length) return null;
    const marker = buf[pos], start = pos - 1;
    pos++;
    if (marker === 0xd9) return null;                          // end of image before any image data
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { keep.push(buf.subarray(start, pos)); continue; }
    if (pos + 2 > buf.length) return null;
    const len = buf.readUInt16BE(pos);
    if (len < 2 || pos + len > buf.length) return null;
    const end = pos + len;
    if (marker === 0xda) { keep.push(buf.subarray(start)); break; }   // start of scan: the rest is image data
    if (DROP.has(marker)) {
      if (marker === 0xe1 && orientation === null) orientation = readOrientation(buf.subarray(pos + 2, end));
    } else keep.push(buf.subarray(start, end));
    pos = end;
  }
  if (!keep.length || keep[keep.length - 1][1] !== 0xda) return null;
  const parts = [Buffer.from([0xff, 0xd8])];
  if (orientation && orientation !== 1) {
    const jfifFirst = keep[0][1] === 0xe0;
    if (jfifFirst) parts.push(keep.shift());
    parts.push(orientationSegment(orientation));
  }
  return Buffer.concat([...parts, ...keep]);
}

module.exports = { stripJpegMetadata, readOrientation };
