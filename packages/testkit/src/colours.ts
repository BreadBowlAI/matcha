import { crc32, deflateSync, inflateSync } from 'node:zlib';

/** Pictures of one colour each, so that it is easy to tell which of them someone can see. */
export const colours = {
  face: 'ff0000',
  post: '0000ff',
  back: 'ff00ff',
  slide: 'ffff00',
  bar: '00ff00',
  dialog: '00ffff',
  sign: 'ff8800',
  cover: '000000',
} as const;

const part = (type: string, data: Buffer) => {
  const named = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  size.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(named));
  return Buffer.concat([size, named, sum]);
};

/** A small PNG of one colour. */
export function pictureOf(colour: string): Buffer {
  const about = Buffer.alloc(13);
  about.writeUInt32BE(8, 0);
  about.writeUInt32BE(8, 4);
  about.set([8, 2], 8);
  const row = Buffer.concat([Buffer.alloc(1), Buffer.from(colour.repeat(8), 'hex')]);
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    part('IHDR', about),
    part('IDAT', deflateSync(Buffer.concat(Array.from({ length: 8 }, () => row)))),
    part('IEND', Buffer.alloc(0)),
  ]);
}

/** How many pixels of a PNG in base64 have each of the colours. */
export function coloursIn(picture: string): Record<keyof typeof colours, number> {
  const png = Buffer.from(picture, 'base64');
  const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  const size = png[25] === 6 ? 4 : 3;
  const packed: Buffer[] = [];
  for (let at = 8; at < png.length; ) {
    const end = at + 8 + png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') packed.push(png.subarray(at + 8, end));
    at = end + 4;
  }
  const rows = inflateSync(Buffer.concat(packed));
  const row = width * size + 1;
  const count = new Map<string, number>();
  for (let y = 0; y < height; y++) {
    for (let x = 1; x < row; x++) {
      const at = y * row + x;
      const left = x > size ? (rows[at - size] ?? 0) : 0;
      const up = y > 0 ? (rows[at - row] ?? 0) : 0;
      const corner = x > size && y > 0 ? (rows[at - row - size] ?? 0) : 0;
      const guess = [0, left, up, (left + up) >> 1, nearest(left, up, corner)][rows[y * row] ?? 0];
      rows[at] = (rows[at] ?? 0) + (guess ?? 0);
    }
    for (let x = 1; x < row; x += size) {
      const colour = rows.toString('hex', y * row + x, y * row + x + 3);
      count.set(colour, (count.get(colour) ?? 0) + 1);
    }
  }
  const all = Object.entries(colours).map(([name, colour]) => [name, count.get(colour) ?? 0]);
  return Object.fromEntries(all);
}

function nearest(left: number, up: number, corner: number): number {
  const guess = left + up - corner;
  const far = [left, up, corner].map((one) => Math.abs(guess - one)) as [number, number, number];
  if (far[0] <= far[1] && far[0] <= far[2]) return left;
  return far[1] <= far[2] ? up : corner;
}
