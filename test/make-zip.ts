import { deflateRawSync } from 'node:zlib';

/** A zip archive with one file, without the index at the end that firstLines() does not need. */
export function makeZip(text: string): Buffer {
  const name = Buffer.from('top-1m.csv');
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(8, 8); // deflate
  header.writeUInt16LE(name.length, 26);
  return Buffer.concat([header, name, deflateRawSync(text)]);
}
