import { C } from './colours.ts';
import { numbers, whisk } from './logo.ts';

// A drawing that shows how the whisk is built, with the numbers it is built from.

const { CIRCLE, LINE, SPACE, HANDLE, UP, DOWN, HALF, TOP, FOOT, HEAD, MIDDLE } = numbers;
const X = 256;
const top = MIDDLE + TOP;
const foot = MIDDLE + FOOT;
const head = MIDDLE + HEAD;
const NOTE = '#C3B1FF';

/** A line to measure by. */
const guide = (d: string, opacity: number, dashes = '') =>
  `<path d="${d}" fill="none" stroke="${C.milk}" stroke-opacity="${opacity}"${dashes && ` stroke-dasharray="${dashes}"`}/>`;
const note = (d: string) => `<path d="${d}" fill="none" stroke="${NOTE}" stroke-width="1.4"/>`;
const words = (x: number, y: number, say: string | number, anchor: 'start' | 'end', size = 15) =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="700" text-anchor="${anchor}" fill="${NOTE}">${say}</text>`;
/** A measure with a small stop at both ends. */
const across = (from: number, to: number, y: number) =>
  note(`M${from} ${y - 4}v8M${from} ${y}H${to}M${to} ${y - 4}v8`);
const down = (x: number, from: number, to: number) =>
  note(`M${x - 4} ${from}h8M${x} ${from}V${to}M${x - 4} ${to}h8`);

/** A place around the middle of the circle. With -1 it is on the left side. */
const at = (degrees: number, side: 1 | -1 = 1, radius = CIRCLE) => {
  const turn = (degrees * Math.PI) / 180;
  return `${X + side * radius * Math.cos(turn)} ${MIDDLE + radius * Math.sin(turn)}`;
};
const angle = (degrees: number, radius: number) =>
  guide(`M${X} ${MIDDLE}L${at(degrees, 1, CIRCLE + 34)}`, 0.6) +
  guide(`M${X} ${MIDDLE}L${at(degrees, -1)}`, 0.25) +
  note(
    `M${X + radius} ${MIDDLE}A${radius} ${radius} 0 0 ${degrees > 0 ? 1 : 0} ${at(degrees, 1, radius)}`,
  );
/** The part of the circle where there is no line. */
const open = (from: number, to: number) =>
  guide(`M${at(from)}A${CIRCLE} ${CIRCLE} 0 0 ${from > 0 ? 1 : 0} ${at(to)}`, 0.55) +
  guide(`M${at(from, -1)}A${CIRCLE} ${CIRCLE} 0 0 ${from > 0 ? 0 : 1} ${at(to)}`, 0.55);

export const built = [
  `<rect x="2" y="2" width="508" height="508" rx="${CIRCLE}" fill="none" stroke="${C.milk}" stroke-opacity=".35"/>`,
  whisk(C.matcha, X, MIDDLE, 1),
  guide(`M${X} 26V486`, 0.7, '6 5'),
  guide(`M96 ${MIDDLE}H416`, 0.55, '6 5'),
  guide(`M104 ${top}H408M104 ${foot}H408`, 0.4),
  `<circle cx="${X}" cy="${MIDDLE}" r="${CIRCLE}" fill="none" stroke="${C.ink}" stroke-opacity=".55"/>`,
  open(-UP, -90),
  open(DOWN, 90),
  angle(-UP, 44),
  words(X + 52, MIDDLE - 16, `${UP}°`, 'start', 13),
  angle(DOWN, 36),
  words(X + 42, MIDDLE + 24, `${DOWN}°`, 'start', 13),
  across(X - HANDLE / 2, X + HANDLE / 2, head - 14),
  words(X + HANDLE / 2 + 10, head - 9, HANDLE, 'start'),
  down(X + HANDLE / 2 + 16, head, head + CIRCLE),
  words(X + HANDLE / 2 + 26, head + CIRCLE / 2 + 5, CIRCLE, 'start'),
  down(X - HANDLE / 2 - 16, head + CIRCLE, top),
  words(X - HANDLE / 2 - 26, top - SPACE / 2 + 5, SPACE, 'end'),
  across(X - HALF, X + HALF, foot + 32),
  words(X + HALF + 10, foot + 37, LINE, 'start'),
  guide(`M${X - CIRCLE} ${MIDDLE}V${foot + 56}`, 0.3),
  across(X - CIRCLE, X, foot + 56),
  words(X - CIRCLE - 10, foot + 61, CIRCLE, 'end'),
].join('');

/** What each number is for. */
export const legend = [
  [CIRCLE, 'the circle, the height of the handle, and the corners of the icon'],
  [LINE, 'every line, with round ends'],
  [SPACE, 'the space under the handle, and its corners'],
  [HANDLE, 'the width of the handle, 3 to 5 with its height'],
  [`${UP}° ${DOWN}°`, 'where the side lines start and end'],
] as const;
