import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodePGS} from '../public/pgs-subtitles.js';

const segment = (type, bytes, time = 1) => {
  const header = Buffer.alloc(13);
  header.write('PG'); header.writeUInt32BE(time * 90000, 2);
  header[10] = type; header.writeUInt16BE(bytes.length, 11);
  return Buffer.concat([header, Buffer.from(bytes)]);
};
test('PGS independent decoding assembles objects, honors run lengths and clears at end time', () => {
  const raw = Buffer.concat([
    segment(0x16, [7,128,4,56,0,0,1,128,0,0,1,0,1,0,0,0,10,0,20]),
    segment(0x14, [0,0,1,235,128,128,255]),
    // A 3x1 object split across two segments: three pixels of palette entry 1.
    segment(0x15, [0,1,0,128,0,0,9,0,3,0,1,0]),
    segment(0x15, [0,1,0,64,131,1,0,0]),
    segment(0x80, []),
    segment(0x16, [7,128,4,56,0,0,2,0,0,0,0], 3),
    segment(0x80, [], 3),
  ]);
  const cues = decodePGS(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.length));
  assert.equal(cues.length, 2);
  assert.equal(cues[0].time, 1);
  assert.equal(cues[0].width, 1920);
  assert.equal(cues[0].images[0].x, 10);
  assert.equal(cues[0].images[0].y, 20);
  assert.deepEqual([...cues[0].images[0].pixels].filter((_,i) => i % 4 === 3), [255,255,255]);
  assert.equal(cues[1].time, 3);
  assert.equal(cues[1].images.length, 0);
});
test('PGS rejects bad headers and ignores a truncated trailing segment', () => {
  assert.throws(() => decodePGS(new ArrayBuffer(13)), /数据头/);
  const part = segment(0x16, [7,128,4,56,0,0,1,0,0,0,0]);
  assert.deepEqual(decodePGS(part.buffer.slice(part.byteOffset, part.byteOffset+part.length-1)), []);
});
