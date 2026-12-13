// Unit test for backend/services/imageMeta.js (no server, no password)
const { stripJpegMetadata } = require('../backend/services/imageMeta');

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { if (ok) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, extra); } };
const seg = (marker, payload) => { const h = Buffer.from([0xff, marker, 0, 0]); h.writeUInt16BE(payload.length + 2, 2); return Buffer.concat([h, payload]); };

// EXIF (little-endian) with orientation 6 and a fake GPS text
function exif(orientation) {
  const t = Buffer.alloc(8 + 2 + 12 * 2 + 4);
  t.write('II', 0, 'latin1'); t.writeUInt16LE(42, 2); t.writeUInt32LE(8, 4); t.writeUInt16LE(2, 8);
  t.writeUInt16LE(0x0112, 10); t.writeUInt16LE(3, 12); t.writeUInt32LE(1, 14); t.writeUInt16LE(orientation, 18);
  t.writeUInt16LE(0x8825, 22); t.writeUInt16LE(4, 24); t.writeUInt32LE(1, 26); t.writeUInt32LE(0, 30);
  return seg(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), t, Buffer.from('GPS 14.5995N 120.9842E', 'latin1')]));
}
const jfif = seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1'));
const dqt = seg(0xdb, Buffer.alloc(65, 1));
const xmp = seg(0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>GPSLatitude</x:xmpmeta>', 'latin1'));
const com = seg(0xfe, Buffer.from('taken at home', 'latin1'));
const sos = Buffer.concat([seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])), Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56]), Buffer.from([0xff, 0xd9])]);
const SOI = Buffer.from([0xff, 0xd8]);

const input = Buffer.concat([SOI, jfif, exif(6), xmp, com, dqt, sos]);
const out = stripJpegMetadata(input);
check('a valid JPEG is accepted', Buffer.isBuffer(out));
check('GPS text is gone', out && !out.includes('GPS 14.5995') && !out.includes('GPSLatitude'));
check('comment is gone', out && !out.includes('taken at home'));
check('JFIF header and tables are kept', out && out.includes(jfif) && out.includes(dqt));
check('image data after the scan start is kept byte for byte', out && out.subarray(out.length - sos.length).equals(sos));
check('orientation 6 is kept in a minimal EXIF block', out && out.includes(Buffer.from('Exif\0\0', 'latin1')) && out[out.indexOf(Buffer.from([0x01, 0x12])) + 9] === 6);
check('the result is smaller', out && out.length < input.length);

const plain = stripJpegMetadata(Buffer.concat([SOI, jfif, exif(1), dqt, sos]));
check('orientation 1 (normal) needs no EXIF block', plain && !plain.includes(Buffer.from('Exif\0\0', 'latin1')));
check('a text file is refused', stripJpegMetadata(Buffer.from('hello world')) === null);
check('a cut-off JPEG is refused', stripJpegMetadata(Buffer.concat([SOI, jfif, dqt.subarray(0, 20)])) === null);
check('a JPEG without image data is refused', stripJpegMetadata(Buffer.concat([SOI, jfif, Buffer.from([0xff, 0xd9])])) === null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
