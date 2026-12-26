import { crc32, deflateSync, inflateSync } from 'node:zlib';

/** A part of a picture, in pixels. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const START = 8;
/** Of a part: how long it is, and what it is called. After what is in it comes a sum. */
const HEAD = 8;
const SUM = 4;

/**
 * Paints parts of a picture black. This is done here, and not in the page, so that the page can't
 * notice it or get in the way.
 */
export function paintOver(png: Buffer, boxes: Box[]): Buffer {
  const parts = partsOf(png);
  const about = parts.find(({ type }) => type === 'IHDR')?.data;
  const [width, height] = [about?.readUInt32BE(0) ?? 0, about?.readUInt32BE(4) ?? 0];
  const [depth, colors, , , interlaced] = about?.subarray(8) ?? [];
  // How Chromium writes them: with or without how see-through each pixel is.
  const size = colors === 6 ? 4 : 3;
  if (depth !== 8 || (colors !== 2 && colors !== 6) || interlaced !== 0) {
    throw new Error('This kind of picture is not known.');
  }
  const packed = parts.filter(({ type }) => type === 'IDAT').map(({ data }) => data);
  const rows = inflateSync(Buffer.concat(packed));
  const row = width * size + 1;
  if (rows.length !== row * height) throw new Error('This picture is not whole.');
  unpack(rows, row, size);
  for (const box of boxes) {
    const [left, right] = [Math.floor(box.x), Math.ceil(box.x + box.width)].map(within(width));
    const [top = 0, bottom = 0] = [box.y, box.y + box.height].map(within(height));
    if (left === undefined || right === undefined || left >= right) continue;
    for (let y = Math.floor(top); y < Math.ceil(bottom); y++) {
      const start = y * row + 1;
      rows.fill(0, start + left * size, start + right * size);
      if (size < 4) continue;
      for (let x = left; x < right; x++) rows[start + x * size + 3] = 255;
    }
  }
  const first = parts.findIndex(({ type }) => type === 'IDAT');
  const painted = { type: 'IDAT', data: deflateSync(rows) };
  const others = parts.filter(({ type }, at) => type !== 'IDAT' || at === first);
  const written = others.map((part) => partFrom(part.type === 'IDAT' ? painted : part));
  return Buffer.concat([png.subarray(0, START), ...written]);
}

const within = (most: number) => (at: number) => Math.min(most, Math.max(0, at));

function partsOf(png: Buffer): { type: string; data: Buffer }[] {
  const parts: { type: string; data: Buffer }[] = [];
  for (let at = START; at + HEAD <= png.length; ) {
    const end = at + HEAD + png.readUInt32BE(at);
    parts.push({ type: png.toString('latin1', at + 4, at + 8), data: png.subarray(at + 8, end) });
    at = end + SUM;
  }
  return parts;
}

function partFrom({ type, data }: { type: string; data: Buffer }): Buffer {
  const part = Buffer.alloc(HEAD + data.length + SUM);
  part.writeUInt32BE(data.length, 0);
  part.write(type, 4, 'latin1');
  data.copy(part, HEAD);
  part.writeUInt32BE(crc32(part.subarray(4, HEAD + data.length)), HEAD + data.length);
  return part;
}

/** What a pixel is likely to be, from the ones on the left, above, and above on the left. */
function guess(how: number, left: number, up: number, corner: number): number {
  if (how === 1) return left;
  if (how === 2) return up;
  if (how === 3) return (left + up) >> 1;
  if (how !== 4) return 0;
  const all = left + up - corner;
  const [toLeft, toUp, toCorner] = [
    Math.abs(all - left),
    Math.abs(all - up),
    Math.abs(all - corner),
  ];
  if (toLeft <= toUp && toLeft <= toCorner) return left;
  return toUp <= toCorner ? up : corner;
}

/**
 * Each row says in its first byte how it was packed: as what is different from the guess. All of
 * them say "as it is" after this, because the best way to pack a row tells a little about what was
 * in it, also when that is painted over.
 */
function unpack(rows: Buffer, row: number, size: number): void {
  for (let start = 0; start < rows.length; start += row) {
    const how = rows[start] ?? 0;
    if (how === 0) continue;
    for (let at = start + 1; at < start + row; at++) {
      const isFirst = at - start <= size;
      const left = isFirst ? 0 : (rows[at - size] ?? 0);
      const corner = isFirst ? 0 : (rows[at - row - size] ?? 0);
      // Above the first row there is nothing.
      rows[at] = (rows[at] ?? 0) + guess(how, left, rows[at - row] ?? 0, corner);
    }
    rows[start] = 0;
  }
}
