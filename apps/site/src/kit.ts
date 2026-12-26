import { C } from './colours.ts';
import { whisk } from './logo.ts';

// A small drawing kit: shapes, people, the agent, windows and things. Every function gives back a
// piece of SVG, and `scenes.ts` puts the pieces together.

export type Point = readonly [x: number, y: number];
/** A place on a limb, and half of how thick the limb is there. */
type Thick = readonly [x: number, y: number, half: number];
/** A colour in the light, and in the shade. */
export type Pair = readonly [light: string, shade: string];
/** Skin in the light, in the shade, and for the lines of a face. */
export type Skin = readonly [light: string, shade: string, line: string];

const round = (value: number) => +value.toFixed(1);
const xy = ([x, y]: Point) => `${round(x)} ${round(y)}`;
/** The item at that place. Before the start it is the first one, and after the end the last one. */
const at = <T>(list: readonly T[], place: number) =>
  list[Math.max(0, Math.min(list.length - 1, place))] as T;
const between = (a: Point, b: Point, part: number): Point => [
  a[0] + (b[0] - a[0]) * part,
  a[1] + (b[1] - a[1]) * part,
];

let ids = 0;
/** An id that nothing else on the page has. */
export const id = (start: string) => `${start}${++ids}`;

/* Shapes. `more` is for other attributes. */

export const draw = (...parts: string[]) => parts.join('');
export const path = (d: string, fill: string) => `<path d="${d}" fill="${fill}"/>`;
export const line = (d: string, colour: string, width = 3, more = '') =>
  `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${more && ` ${more}`}/>`;
export const circle = (x: number, y: number, radius: number, fill: string, more = '') =>
  `<circle cx="${x}" cy="${y}" r="${radius}" fill="${fill}"${more && ` ${more}`}/>`;
export const rect = (
  x: number,
  y: number,
  width: number,
  height: number,
  corner: number,
  fill: string,
  more = '',
) =>
  `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${corner}" fill="${fill}"${more && ` ${more}`}/>`;
export const text = (x: number, y: number, words: string, size = 22, fill = C.ink, more = '') =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}"${more && ` ${more}`}>${words}</text>`;

/** Something that was drawn around 0,0, in another place, size and direction. */
export const put = (x: number, y: number, size: number, turn: number, ...parts: string[]) =>
  `<g transform="translate(${xy([x, y])})${turn ? ` rotate(${round(turn)})` : ''}${size === 1 ? '' : ` scale(${size})`}">${draw(...parts)}</g>`;

/** A shape with a side in the shade. The light part is the same shape, moved a little inside it. */
export function shaded(d: string, [light, shade]: Pair, x: number, y: number, inside = '') {
  const clip = id('c');
  return `<clipPath id="${clip}"><path d="${d}"/></clipPath>${path(d, shade)}<g clip-path="url(#${clip})"><path d="${d}" fill="${light}" transform="translate(${x} ${y})"/>${inside}</g>`;
}

/** On the way from b to c, with a before them and d after, so that the whole line is smooth. */
const curve = (a: number, b: number, c: number, d: number, part: number) =>
  0.5 *
  (2 * b +
    (c - a) * part +
    (2 * a - 5 * b + 4 * c - d) * part * part +
    (3 * b - a - 3 * c + d) * part * part * part);

/** The outline of an arm, a leg or a body, which bends smoothly through the points. */
export function limb(points: readonly Thick[], { steps = 8, flat = false } = {}) {
  const spine: Thick[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b, c, d] = [at(points, i - 1), at(points, i), at(points, i + 1), at(points, i + 2)];
    for (let step = 0; step < steps; step++) {
      const go = (n: 0 | 1 | 2) => curve(a[n], b[n], c[n], d[n], step / steps);
      spine.push([go(0), go(1), go(2)]);
    }
  }
  spine.push(at(points, points.length));

  const edge = (way: 1 | -1) =>
    spine.map(([x, y, half], i): Point => {
      const [from, to] = [at(spine, i - 1), at(spine, i + 1)];
      const [across, down] = [to[0] - from[0], to[1] - from[1]];
      const long = Math.hypot(across, down) || 1;
      return [x + way * (down / long) * half, y - way * (across / long) * half];
    });
  const there = edge(1);
  const back = edge(-1).reverse();

  const along = (side: Point[]) =>
    draw(
      ...side
        .slice(1, -1)
        .map((point, i) => `Q${xy(point)} ${xy(between(point, at(side, i + 2), 0.5))}`),
      `L${xy(at(side, side.length))}`,
    );
  const roundEnd = (half: number, to: Point) => `A${round(half)} ${round(half)} 0 0 1 ${xy(to)}`;
  const joints = points
    .slice(1, -1)
    .map(([x, y, half]) => {
      const [r, across] = [round(half), round(2 * half)];
      return `M${xy([x - half, y])}a${r} ${r} 0 1 1 ${across} 0a${r} ${r} 0 1 1 ${-across} 0Z`;
    })
    .join('');
  return draw(
    `M${xy(at(there, 0))}${along(there)}`,
    flat ? `L${xy(at(back, 0))}` : roundEnd(at(spine, spine.length)[2], at(back, 0)),
    `${along(back)}${roundEnd(at(spine, 0)[2], at(there, 0))}Z${joints}`,
  );
}

/* People */

interface Leg {
  hip: Point;
  knee: Point;
  ankle: Point;
  trousers: Pair;
  skin: string;
  shoe?: string;
  /** The colour of the lines between the toes, when the foot is bare. */
  toes?: string;
  /** How far the foot turns down from straight right, in degrees. `false` when nobody can see it. */
  foot?: number | false;
  size: number;
}

export function leg(part: Leg) {
  const { hip, knee, ankle, trousers, skin, shoe = C.ink, toes, foot = 0, size } = part;
  const shin = limb([
    [...between(knee, ankle, 0.85), 10 * size],
    [...ankle, 9 * size],
  ]);
  const cloth = limb(
    [
      [...hip, 43 * size],
      [...between(hip, knee, 0.55), 39 * size],
      [...knee, 30 * size],
      [...between(knee, ankle, 0.5), 24 * size],
      [...between(knee, ankle, 0.93), 17 * size],
    ],
    { flat: true },
  );
  const end = toes
    ? path('M-11-12C-12-3-18 3-16 11C-13 17 28 17 44 14C54 12 53 3 45 1C32-1 19-7 12-14Z', skin) +
      line('M38 3C41 5 41 8 39 10M32 2C35 4 35 7 33 9', toes, 2)
    : path('M-13-16C-14-6-18 4-17 15H51C54 6 47-1 37-3C26-6 19-9 13-17C6-13-6-12-13-16Z', shoe) +
      path('M-17 13H52C53 17 52 21 49 21H-15C-18 20-18 16-17 13Z', C.white);
  return draw(
    path(shin, skin),
    foot === false ? '' : put(...ankle, size, foot, end),
    shaded(cloth, trousers, 7, -8),
  );
}

const HANDS = {
  fist: 'M-9-9C0-14 12-16 21-13C28-10 29-2 27 5C25 12 16 15 6 14C0 13-6 11-9 9Z',
  point: 'M-9-9C0-14 10-14 18-12L42-11C47-11 48-4 43-3L24-2C27 2 26 11 18 13C8 15-2 13-9 9Z',
};
type Hand = keyof typeof HANDS;
export const hand = (
  kind: Hand,
  at: Point,
  size: number,
  turn: number,
  [light, shade]: Skin | Pair,
) =>
  put(
    ...at,
    size,
    turn,
    path(HANDS[kind], light),
    kind === 'fist' ? line('M12-13C17-9 18-5 17-1M20-11C24-8 25-4 24 0', shade, 2.4) : '',
  );

interface Arm {
  shoulder: Point;
  elbow: Point;
  wrist: Point;
  sleeve: Pair;
  /** The sleeve stops above the elbow. */
  short?: boolean;
  skin: Skin | Pair;
  /** Left out when nobody can see it. */
  hand?: Hand;
  /** How far the hand turns away from the arm, in degrees. */
  turn?: number;
  size: number;
}

export function arm(part: Arm) {
  const { shoulder, elbow, wrist, sleeve, short = false, skin, turn = 0, size } = part;
  const bare = limb([
    [...shoulder, 15 * size],
    [...between(shoulder, elbow, 0.55), 15 * size],
    [...elbow, 13.5 * size],
    [...between(elbow, wrist, 0.55), 11.5 * size],
    [...wrist, 9.5 * size],
  ]);
  const upper: Thick[] = [
    [...shoulder, 26 * size],
    [...between(shoulder, elbow, 0.55), 23 * size],
  ];
  const lower: Thick[] = short
    ? [[...between(shoulder, elbow, 0.72), 21 * size]]
    : [
        [...elbow, 18 * size],
        [...between(elbow, wrist, 0.55), 14 * size],
        [...between(elbow, wrist, 0.88), 14.5 * size],
      ];
  const lean = (Math.atan2(wrist[1] - elbow[1], wrist[0] - elbow[0]) * 180) / Math.PI;
  return draw(
    path(bare, skin[0]),
    part.hand ? hand(part.hand, wrist, size, lean + turn, skin) : '',
    shaded(limb([...upper, ...lower], { flat: true }), sleeve, 5, -5),
  );
}

export const torso = (colours: Pair, ...points: Thick[]) =>
  shaded(limb(points, { steps: 10 }), colours, 8, -6);

/** Short, simple hair in one flat colour, and what is behind the head, if there is anything. */
type Hair = (colour: string) => { front: string; behind?: string };
const BACK = 'M-23 9C-31 2-36-12-34-27';
const NAPE = 'C-16 4-19 8-23 9Z';
const cut =
  (shape: string, ...curls: [x: number, y: number, radius: number][]): Hair =>
  (colour) => ({
    front: path(shape + NAPE, colour) + draw(...curls.map((curl) => circle(...curl, colour))),
  });

export const hair = {
  fringe: cut(
    `${BACK}C-32-48-15-60 5-60C27-60 41-46 39-27C38.5-20 36-15 31-10C29-15 28-19 25-22C23-17 20-14 15-13C17-16 18-20 17-24C10-17 2-13-7-12C-12-12-15-8-14-2`,
  ),
  curtain: cut(
    `${BACK}C-33-47-19-60-2-59C2-59 5-58 7-56C25-64 43-50 41-29C40-19 37-11 32-6C28-20 21-36 8-46C8-31-2-18-12-12C-15-9-15-5-14-2`,
  ),
  messy: cut(
    'M-23 9C-32 1-36-14-32-28C-38-34-34-46-25-46C-25-56-13-62-5-57C1-67 17-67 21-58C32-62 43-53 39-42C45-36 42-25 33-21C33-25 31-28 28-30C22-24 12-23 4-28C2-20-3-15-9-13C-13-11-15-7-14-2',
  ),
  side: cut(
    `${BACK}C-34-46-20-58-4-58C8-66 34-60 40-42C44-30 38-20 30-14C28-21 25-26 19-29C12-26 2-28-5-33C-5-23-8-16-11-13C-14-10-15-6-14-2`,
  ),
  curls: cut(
    'M-23 9C-31 2-36-12-33-24L-6-26C-12-16-15-9-14-2',
    [-27, -20, 11],
    [-28, -35, 13],
    [-17, -48, 14],
    [0, -54, 14],
    [17, -51, 13],
    [30, -41, 11],
    [34, -28, 8],
    [-8, -32, 16],
    [10, -36, 15],
    [24, -31, 9],
  ),
  /** Under a cap, the wrong way round. */
  under:
    (cap: Pair): Hair =>
    (colour) => ({
      behind: path('M-28-34C-42-36-56-30-62-20C-60-15-44-14-30-18Z', cap[1]),
      front: draw(
        path(
          `${BACK}L-30-42H32L36-28C37-20 35-15 30-10C28-15 27-19 24-22C20-17 14-16 8-20C2-15-6-13-11-12C-14-10-15-6-14-2${NAPE}`,
          colour,
        ),
        shaded('M-36-24C-39-47-20-62 3-62C27-62 42-47 38-27C14-31-12-30-36-24Z', cap, 7, -4),
        path('M12-30.5C13-41 29-41 31-29.5C25-30.5 18-31 12-30.5Z', colour),
      ),
    }),
};

export interface Person {
  skin: Skin;
  hair: Hair;
  colour: string;
}
interface Head {
  /** Where the neck starts. */
  neck: Point;
  size: number;
  turn?: number;
  eyes?: 'open' | 'shut';
  talks?: boolean;
  headphones?: string;
}

/** A head that looks to the right. */
export function head({ skin: [light, shade, dark], hair, colour }: Person, part: Head) {
  const { neck, size, turn = 0, eyes = 'open', talks = false, headphones } = part;
  const { front, behind = '' } = hair(colour);
  const face =
    'M-23 2C-31-18-23-41 3-42C21-43 30-31 29-17C29-13 30-10 32-6L38 4C39 8 36 10 32 10C33 15 32 19 29 24C26 32 13 35 3 31C-8 28-19 18-23 2Z';
  const drawing = draw(
    behind,
    path('M-14 12C-14 34-18 44-22 60H16C12 48 10 40 12 26Z', shade),
    path(face, light),
    circle(12, 9, 6.5, '#F0806F', 'opacity=".38"'),
    talks
      ? path('M15 14C20 16 26 16 30 14C30 23 18 26 15 14Z', dark)
      : line('M16 16C20 21 26 21 29 17', dark, 2.8),
    eyes === 'shut'
      ? line('M13-5C16-1 22-1 25-5', dark, 2.8)
      : '<ellipse cx="20" cy="-5.5" rx="3.2" ry="4.7" fill="#3A2118"/><circle cx="21.2" cy="-7.3" r="1.2" fill="#fff"/>',
    line('M12-15C16-18 22-18 26-15', dark, 2.8),
    front,
    path('M-10-6C-17-9-20 1-14 6C-10 9-6 6-6 1Z', light),
    line('M-11-2C-14-2-15 1-12 3', shade, 2.4),
    headphones
      ? path('M-17-4C-24-30-19-57 2-65C6-66 9-62 5-60C-11-53-16-30-9-4Z', headphones) +
          `<ellipse cx="-12" cy="1" rx="10" ry="13" fill="${headphones}"/><ellipse cx="-14" cy="1" rx="6" ry="9" fill="${C.ink}" opacity=".18"/>`
      : '',
  );
  return put(...neck, size, turn, put(4, -54, 1, 0, drawing));
}

/* The agent: a mouse pointer with arms and legs */

/** Where the knee or elbow is, and then the foot or hand. */
type Bend = readonly [x: number, y: number, endX: number, endY: number];
interface Agent {
  at: Point;
  size?: number;
  tilt?: number;
  /** Looks the other way. */
  flip?: boolean;
  /** Left and right. An empty list leaves them out. */
  legs?: readonly Bend[];
  arms?: readonly Bend[];
  /** How far each foot turns, in degrees. */
  feet?: readonly [left: number, right: number];
  /** The right arm goes behind the body. */
  behind?: boolean;
  limbs?: string;
  eyes?: 'open' | 'happy' | 'tired' | 'blindfold';
  /** How far the eyes look to the right. */
  look?: number;
  hops?: boolean;
}

const POINTER = 'M0-60L43 38L0 17L-43 38Z';
/** A thick line around the pointer rounds its corners. */
export const pointer = (colour: string, width: number) =>
  `<path d="${POINTER}" fill="${colour}" stroke="${colour}" stroke-width="${width}"/>`;
/** A hand of the agent. Also drawn on its own, in front of what the agent holds. */
export const grip = (x: number, y: number, size = 1) =>
  circle(x, y, round(10.5 * size), C.white) + circle(x, y, round(8 * size), C.coral);

export function agent(part: Agent) {
  const { at: place, size = 1, tilt = -20, flip = false, look = 0, limbs = C.ink } = part;
  const straight: Bend[] = [
    [-14, 70, -18, 100],
    [14, 70, 18, 100],
  ];
  const [leftFoot, rightFoot] = part.feet ?? [0, 0];
  const foot = path('M-6-6C-8 0-8 5-7 7H17C19 1 13-2 7-3Z', limbs);
  const bend = (from: string, [x, y, endX, endY]: Bend) =>
    line(`M${from}Q${x},${y} ${endX},${endY}`, limbs, 8);
  const legs = (part.legs ?? straight).map(
    (leg, right) =>
      bend(right ? '11,24' : '-11,24', leg) +
      put(leg[2], leg[3], 1, right ? rightFoot : leftFoot, foot),
  );
  const [left = '', right = ''] = (part.arms ?? []).map(
    (arm, right) => bend(right ? '24,8' : '-24,8', arm) + grip(arm[2], arm[3]),
  );

  const eye = (x: number) => `<rect x="${x + look}" y="-12" width="7.5" height="15" rx="3.7"/>`;
  const eyes = {
    open: () => `<g class="blink" fill="${C.ink}">${eye(-14)}${eye(7)}</g>`,
    happy: () => line(`M${-16 + look}-3q5.5-8 11 0M${5 + look}-3q5.5-8 11 0`, C.ink, 4.4),
    tired: () => line(`M${-15 + look}-6h10M${6 + look}-6h10`, C.ink, 4.4),
    blindfold: () =>
      `<g transform="rotate(-3)">${rect(-31, -15, 62, 19, 3, C.butter)}${path('M29-9l20-9l-3 11l9 6l-24 2z', C.butterDark)}</g>`,
  }[part.eyes ?? 'open'];

  const half = id('a');
  const drawing = draw(
    `<g${part.hops ? ' class="hop"' : ''}>`,
    ...legs,
    part.behind ? right : '',
    `<g transform="rotate(${tilt})">`,
    `<g stroke-linejoin="round">${pointer(C.white, 33)}${pointer(C.coral, 20)}</g>`,
    `<clipPath id="${half}"><path d="M0-90H90V90H0Z"/></clipPath>`,
    `<g clip-path="url(#${half})" stroke-linejoin="round" opacity=".55">${pointer(C.coralDark, 20)}</g>`,
    `</g><g transform="rotate(${tilt * 0.35})">${eyes()}</g>`,
    left,
    part.behind ? '' : right,
    '</g>',
  );
  return flip
    ? `<g transform="translate(${xy(place)}) scale(${-size} ${size})">${drawing}</g>`
    : put(...place, size, 0, drawing);
}

/* Windows and things */

interface Window {
  at: Point;
  width: number;
  height: number;
  title?: string;
  bar?: string;
  barHeight?: number;
  shadow?: boolean;
}
export function browser(part: Window, ...inside: string[]) {
  const { at: place, width, height, title, bar = C.ink, barHeight = 40, shadow = true } = part;
  const middle = barHeight / 2;
  return put(
    ...place,
    1,
    0,
    shadow ? rect(14, 14, width, height, 16, C.ink, 'opacity=".16"') : '',
    rect(0, 0, width, height, 16, C.white),
    path(
      `M0 ${barHeight}V16A16 16 0 0 1 16 0H${width - 16}A16 16 0 0 1 ${width} 16V${barHeight}Z`,
      bar,
    ),
    `<g opacity=".9">${draw(...[22, 40, 58].map((x) => circle(x, middle, 5.5, C.white)))}</g>`,
    title ? text(80, middle + 6, title, 17, C.white) : '',
    ...inside,
  );
}

/** A tin of matcha, 100 wide and 120 high, from its top left corner. */
export const tin = (x: number, y: number, size: number, label = C.milk) =>
  put(
    x,
    y,
    size,
    0,
    shaded('M4 24H96V112Q96 120 88 120H12Q4 120 4 112Z', [C.leaf, C.leafDark], -14, 0),
    path('M4 50H96V94H4Z', label),
    `<path d="M82 50H96V94H82Z" fill="${C.ink}" opacity=".1"/>`,
    whisk(C.leaf, 50, 79.4, 0.1),
    shaded(
      'M6 0H94Q100 0 100 6V20Q100 26 94 26H6Q0 26 0 20V6Q0 0 6 0Z',
      [C.matcha, C.matchaDark],
      -14,
      0,
    ),
  );

/** An iced matcha to go. The place is the middle of its lid, and `straw` is how far the straw leans. */
export const iced = (x: number, y: number, size: number, turn: number, straw: number) =>
  put(
    x,
    y,
    size,
    turn,
    line(`M0 6L${straw}-30`, C.lilacDark, 5),
    shaded(
      'M-18 0H18L13.5 52Q13 57 8 57H-8Q-13 57-13.5 52Z',
      ['#EDF2D6', '#CFD8B2'],
      -6,
      0,
      path('M-22 6H22V26C14 33 6 21-3 28C-10 33-16 27-22 31Z', C.matchaDark) +
        path('M-10 10h9v9h-9zM3 13l8-2l2 8l-8 2z', C.matcha),
    ),
    rect(-21, -4, 42, 7, 3.5, C.forest),
  );

/** A bowl of matcha, 100 wide. The place is the middle of its rim. */
export const bowl = (x: number, y: number, size: number, steam = '') =>
  put(
    x,
    y,
    size,
    0,
    steam,
    shaded('M-50 0C-49 34-30 54-16 57V64H16V57C30 54 49 34 50 0Z', [C.white, '#D9DECF'], 10, -4),
    `<ellipse rx="50" ry="11" fill="${C.white}"/>`,
    `<ellipse cy="1" rx="43" ry="7.6" fill="${C.leaf}"/>`,
    `<ellipse cy="2.5" rx="39" ry="5.6" fill="${C.matcha}"/>`,
  );
export const steam = `<g class="steam">${['M-14-18C-24-34-4-44-14-62', 'M12-20C2-38 22-50 12-72']
  .map((d) => line(d, C.white, 6, 'opacity=".85"'))
  .join('')}</g>`;

/** A tea leaf that grows up from the place. */
export function leaf(
  x: number,
  y: number,
  long: number,
  turn: number,
  [fill, vein]: Pair = [C.leaf, '#3A6A30'],
) {
  const wide = long * 0.24;
  /** Two veins, one to each side. */
  const veins = (from: number, out: number, to: number) =>
    [1, -1].map((way) => `M0 ${-long * from}L${way * wide * out} ${-long * to}`).join('');
  const half = `C${wide * 1.5} ${-long * 0.3} ${wide} ${-long * 0.8} 0 ${-long}`;
  return put(
    x,
    y,
    1,
    turn,
    path(
      `M0 0C${-wide * 1.5} ${-long * 0.3} ${-wide} ${-long * 0.8} 0 ${-long}C${wide} ${-long * 0.8} ${wide * 1.5} ${-long * 0.3} 0 0Z`,
      fill,
    ),
    `<path d="M0 0${half}Z" fill="${vein}" opacity=".5"/>`,
    line(
      `M0 ${long * 0.12}V${-long * 0.86}${veins(0.25, 0.6, 0.4)}${veins(0.45, 0.55, 0.6)}`,
      vein,
      Math.max(2, long * 0.016),
    ),
  );
}

export const parcel = (x: number, y: number, size: number) =>
  put(
    x,
    y,
    size,
    0,
    shaded('M0 0H92V70H0Z', [C.butter, C.butterDark], -16, 0),
    path('M36 0H56V24L46 17L36 24Z', C.white),
  );
