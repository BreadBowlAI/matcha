import { C } from './colours.ts';

// The Matcha logo: a bamboo whisk made of a handle and three lines, a bit like a power button, and
// the word beside it, drawn with the same line. Nothing is traced. Everything is worked out from
// the few numbers below, and every size and every file uses the same whisk.

const round = (value: number) => +value.toFixed(3);
const sin = (degrees: number) => Math.sin((degrees * Math.PI) / 180);
const cos = (degrees: number) => Math.cos((degrees * Math.PI) / 180);

/* The whisk, measured on the icon, which is a square of 512. */

/** The radius of the circle that the side lines lie on. The handle is as high, the icon's corners as round. */
const CIRCLE = 110;
/** How wide the three lines are. Their ends are round. */
const LINE = 30;
/** Between the handle and the lines. The corners of the handle are as round. */
const SPACE = 20;
/** How wide the handle is: 3 to 5 with its height. */
const HANDLE = 66;
/** The side lines start this many degrees above the middle of the circle... */
const UP = 60;
/** ...and end this many degrees below it. */
const DOWN = 45;

const HALF = LINE / 2;
// Where the lines start and end, and where the handle starts, seen from the middle of the circle.
const TOP = -CIRCLE * sin(UP) - HALF;
const FOOT = CIRCLE * sin(DOWN) + HALF;
const HEAD = TOP - SPACE - CIRCLE;

/** The four shapes: handle, left line, middle line, right line. x, y is the middle of the circle. */
function shapes(x: number, y: number, scale: number) {
  const bar = (width: number, from: number, to: number, corner: number) =>
    `<rect x="${round(x - (width / 2) * scale)}" y="${round(y + from * scale)}" width="${round(width * scale)}" height="${round((to - from) * scale)}" rx="${round(corner * scale)}"/>`;

  /** 1 is the right line, and -1 is the same line in a mirror. */
  const side = (mirror: 1 | -1) => {
    /** A place on a circle, or `past` the end of the line there. */
    const at = (radius: number, degrees: number, past = 0) => {
      const across = round((radius * cos(degrees) - past * sin(degrees)) * scale);
      const down = (radius * sin(degrees) + past * cos(degrees)) * scale;
      return `${round(x + mirror * across)} ${round(y + down)}`;
    };
    const arc = (radius: number, turn: 1 | -1, to: string) =>
      `A${round(radius * scale)} ${round(radius * scale)} 0 0 ${turn === mirror ? 1 : 0} ${to}`;
    // Two quarter circles. In one half circle, the smallest rounding pushes the end out of place.
    const end = (degrees: number, to: number, past: number) =>
      arc(HALF, 1, at(CIRCLE, degrees, past)) + arc(HALF, 1, at(to, degrees));
    const outer = CIRCLE + HALF;
    const inner = CIRCLE - HALF;
    return `<path d="M${at(outer, -UP)}${arc(outer, 1, at(outer, DOWN))}${end(DOWN, inner, HALF)}${arc(inner, -1, at(inner, -UP))}${end(-UP, outer, -HALF)}Z"/>`;
  };

  return [bar(HANDLE, HEAD, HEAD + CIRCLE, SPACE), side(-1), bar(LINE, TOP, FOOT, HALF), side(1)];
}

export const whisk = (colour: string, x: number, y: number, scale: number) =>
  `<g fill="${colour}">${shapes(x, y, scale).join('')}</g>`;

/* The word: small letters 100 high, standing on 100. */

const STROKE = 17;
const UPPER = STROKE / 2;
const LOWER = 100 - UPPER;
const RING = 50 - UPPER;
const WORD = 626;

const stem = (x: number, top = UPPER) => `M${round(x)} ${top}V${LOWER}`;
const arch = (x: number, width: number) =>
  `M${round(x)} ${UPPER + width / 2}a${width / 2} ${width / 2} 0 0 1 ${width} 0V${LOWER}`;
const letter = {
  m: (x: number) => stem(x + UPPER) + arch(x + UPPER, 51) + arch(x + UPPER + 51, 51),
  a: (x: number) =>
    `M${round(x + UPPER)} 50a${RING} ${RING} 0 0 0 ${2 * RING} 0a${RING} ${RING} 0 0 0 ${-2 * RING} 0${stem(x + 100 - UPPER)}`,
  t: (x: number) =>
    `M${x + 20} ${UPPER - 30}V${LOWER - 21}a21 21 0 0 0 21 21h7M${x + UPPER} ${UPPER}H${x + 48}`,
  c: (x: number) => {
    const [across, up] = [RING * Math.cos(0.82), RING * Math.sin(0.82)];
    return `M${round(x + 50 + across)} ${round(50 - up)}A${RING} ${RING} 0 1 0 ${round(x + 50 + across)} ${round(50 + up)}`;
  },
  h: (x: number) => stem(x + UPPER, UPPER - 42) + arch(x + UPPER, 62),
};
const word =
  letter.m(0) + letter.a(140) + letter.t(257) + letter.c(324) + letter.h(426) + letter.a(526);

/* Together: the same line width, on the same line, with enough air that nobody reads the whisk as a letter. */

const SCALE = STROKE / LINE;
const AIR = 42;
const EDGE = 6;
const WIDE = (CIRCLE + HALF) * SCALE;
const X = -AIR - WIDE;
const Y = 100 - FOOT * SCALE;

interface Colours {
  word: string;
  whisk: string;
}

/** What fits around the whole logo. */
export const logoBox = [
  X - WIDE - EDGE,
  Y + HEAD * SCALE - EDGE,
  AIR + 2 * WIDE + WORD + 2 * EDGE,
  100 - Y - HEAD * SCALE + 2 * EDGE,
]
  .map(round)
  .join(' ');

export const logo = (colours: Colours) =>
  `<g class="whisk">${whisk(colours.whisk, X, Y, SCALE)}</g><path d="${word}" fill="none" stroke="${colours.word}" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"/>`;

/** The logo's colours on a light page, on a green one, and on a dark one. */
export const on = {
  light: { word: C.ink, whisk: C.leaf },
  green: { word: C.ink, whisk: C.ink },
  dark: { word: C.milk, whisk: C.matcha },
};

/** The middle of the circle on the icon, so that the space above and below the whisk is the same. */
const MIDDLE = 256 - (HEAD + FOOT) / 2;

interface Tile {
  tile?: string;
  corner?: number;
  scale?: number;
}

/** The whisk in the middle of a square of 512, on a tile when `tile` gives it a colour. */
export const icon = (colour: string, { tile, corner = CIRCLE, scale = 1 }: Tile = {}) =>
  (tile
    ? `<rect width="512" height="512"${corner ? ` rx="${corner}"` : ''} fill="${tile}"/>`
    : '') + whisk(colour, 256, 256 + (MIDDLE - 256) * scale, scale);

/* The files in `assets`. */

const how = `<!--
  How to draw the whisk again, on a square of 512:
  - A circle of radius ${CIRCLE} around the point 256,${round(MIDDLE)}.
  - Three lines, ${LINE} wide, with round ends. Two lie on the circle, from ${UP} degrees above its middle to ${DOWN} degrees below. The left one is the right one in a mirror.
  - The third runs down the middle. It starts and ends level with the other two.
  - The handle is ${HANDLE} wide and ${CIRCLE} high, with corners of ${SPACE}. It floats ${SPACE} above the lines.
-->`;

/** A drawing as a file, with one shape on each line. */
const file = (box: string, drawing: string, note = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">\n<title>Matcha</title>\n${note}${drawing.replace(/<(?=rect|path|g|\/g)/g, '\n<')}\n</svg>\n`.replace(
    /\n+/g,
    '\n',
  );
const iconFile = (colour: string, tile?: Tile) =>
  file('0 0 512 512', icon(colour, tile), how).replace('<svg ', '<svg width="512" height="512" ');

export const files: Record<string, string> = {
  'matcha-logo-on-light.svg': file(logoBox, logo(on.light)),
  'matcha-logo-on-green.svg': file(logoBox, logo(on.green)),
  'matcha-logo-on-dark.svg': file(logoBox, logo(on.dark)),
  'matcha-whisk.svg': iconFile(C.leaf),
  'matcha-icon.svg': iconFile(C.matcha, { tile: C.ink }),
  // For app stores, which round the corners themselves.
  'matcha-icon-square.svg': iconFile(C.matcha, { tile: C.ink, corner: 0 }),
};

/** The numbers, for the picture that shows how the whisk is built. */
export const numbers = { CIRCLE, LINE, SPACE, HANDLE, UP, DOWN, HALF, TOP, FOOT, HEAD, MIDDLE };
