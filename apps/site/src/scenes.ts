import { C } from './colours.ts';
import {
  agent,
  arm,
  bowl,
  browser,
  circle,
  draw,
  grip,
  hair,
  hand,
  head,
  iced,
  id,
  leaf,
  leg,
  limb,
  line,
  type Pair,
  type Person,
  parcel,
  path,
  pointer,
  put,
  rect,
  type Skin,
  shaded,
  steam,
  text,
  tin,
  torso,
} from './kit.ts';

// All the pictures on the homepage. The person in lilac is you, the coral pointer is your agent, and
// what is green is Matcha.

export interface Scene {
  width: number;
  height: number;
  /** For people who can't see the picture. Empty when it is only there to look nice. */
  label: string;
  draw: () => string;
}
const scene = (width: number, height: number, label: string, draw: () => string): Scene => ({
  width,
  height,
  label,
  draw,
});

const FAIR: Skin = ['#F9CDB2', '#E9AB8B', '#B76C4E'];
const ROSY: Skin = ['#F5BF9A', '#E0A07A', '#A9623F'];
const WARM: Skin = ['#F3CDA6', '#DFAC80', '#99623E'];
const TAN: Skin = ['#DDA878', '#C28A5B', '#7F4E2C'];
/** What is on the far side of a body is in the shade. */
const far = ([, shade, dark]: Skin): Pair => [shade, dark];

const LILAC: Pair = [C.lilac, C.lilacDark];
const VIOLET: Pair = [C.lilacDark, '#7259CC'];
const MILK: Pair = [C.milk, '#D3D9C2'];
const BUTTER: Pair = [C.butter, C.butterDark];
const BUTTER_FAR: Pair = ['#E9B93F', C.butterDark];
const GREEN: Pair = [C.matcha, C.matchaDark];
const LEAF: Pair = [C.leaf, C.leafDark];
const YOUNG: Pair = [C.matchaDark, '#7C9A35'];
const NIGHT: Pair = ['#1D5243', C.ink];
const GREY = '#CBD5BA';
const SOFT = '#5C6B5E';

const middle = 'text-anchor="middle"';
const bold = 'font-weight="700"';
const strong = 'font-weight="600"';
const code = 'class="code"';

/** A button with words on it, 50 high. */
const button = (x: number, y: number, width: number, words: string, height = 50) =>
  rect(x, y, width, height, height / 2, C.ink) +
  text(x + width / 2, y + height / 2 + 8, words, 22, C.white, `${middle} ${bold}`);
/** Text that nobody needs to read. */
const bar = (x: number, y: number, width: number, height = 12, fill = C.pale) =>
  rect(x, y, width, height, height / 2, fill);
/** The shadow under something that stands on the ground. */
const ground = (x: number, y: number, half: number) =>
  `<ellipse cx="${x}" cy="${y}" rx="${half}" ry="${half * 0.075}" fill="#DDE8B4"/>`;

/** The first picture: you relax, and your agent works around you. */
export const hammock = scene(
  1440,
  640,
  'Someone relaxes with a bowl of matcha in a hammock between two giant browser windows, and says: order more matcha, please. Small pointers with arms and legs put a tin in the cart, fill in the order and bring the parcel.',
  () => {
    const you: Person = { skin: FAIR, hair: hair.messy, colour: '#EFC25E' };
    const field = (y: number, label: string, words: string) =>
      draw(
        text(22, y - 10, label, 18, SOFT),
        rect(22, y, 286, 50, 10, C.pale),
        text(38, y + 33, words, 22, C.ink, strong),
      );
    const shop = browser(
      { at: [92, 92], width: 324, height: 468, title: 'Tea shop' },
      rect(22, 60, 280, 200, 12, C.pale),
      tin(94, 76, 1.36),
      text(24, 300, 'Matcha tin', 25, C.ink, bold),
      text(300, 300, '$38', 25, C.ink, 'text-anchor="end"'),
      button(22, 324, 280, 'Add to cart', 54),
      bar(22, 400, 190),
      bar(22, 424, 130),
    );
    const order = browser(
      { at: [1026, 62], width: 330, height: 498, title: 'Your order', bar: C.forest },
      field(92, 'First name', 'Ad'),
      field(188, 'Address', 'Tea Lane 1'),
      field(284, 'Delivery', 'Friday'),
      rect(22, 366, 286, 54, 27, C.ink),
      text(112, 401, 'Check out', 22, C.white, `${middle} ${bold}`),
    );
    const person = draw(
      arm({
        shoulder: [604, 330],
        elbow: [508, 264],
        wrist: [548, 214],
        sleeve: [C.lilacDark, C.lilacDark],
        skin: far(you.skin),
        size: 0.9,
      }),
      leg({
        hip: [726, 430],
        knee: [832, 322],
        ankle: [876, 420],
        trousers: ['#DDE3CB', '#C3CAAF'],
        skin: you.skin[1],
        foot: false,
        size: 0.84,
      }),
      torso(LILAC, [588, 306, 22], [622, 338, 43], [676, 386, 40], [728, 430, 40]),
      leg({
        hip: [724, 430],
        knee: [838, 300],
        ankle: [930, 268],
        trousers: MILK,
        skin: you.skin[0],
        toes: you.skin[2],
        foot: -84,
        size: 0.86,
      }),
      head(you, { neck: [580, 306], size: 1.22, turn: -30, eyes: 'shut' }),
      bowl(738, 236, 0.9, steam),
      arm({
        shoulder: [622, 344],
        elbow: [676, 398],
        wrist: [716, 292],
        sleeve: LILAC,
        skin: you.skin,
        hand: 'fist',
        turn: 14,
        size: 0.9,
      }),
    );
    const cloth = {
      behind:
        'M462 214C530 330 630 420 730 420C840 420 926 326 984 206C932 350 846 470 730 470C622 470 520 356 462 214Z',
      front:
        'M462 214C520 350 622 462 730 462C846 462 932 350 984 206C954 420 850 536 728 536C604 536 498 430 462 214Z',
      stripes:
        'M520 356C560 430 610 488 660 526M600 440C640 482 690 512 728 534M930 340C900 410 850 480 800 520M850 430C820 470 780 505 740 532',
    };
    return draw(
      circle(722, 330, 290, C.matcha),
      circle(722, 330, 290, C.white, 'opacity=".28"'),
      leaf(60, 566, 300, -20),
      leaf(30, 566, 240, -48),
      leaf(120, 566, 330, -2),
      leaf(1390, 566, 330, 14),
      leaf(1420, 566, 260, 40),
      leaf(1340, 566, 300, -6),
      path('M-400 556H1840V640H-400Z', C.matchaDark),
      shop,
      order,
      line('M416 196L464 216M416 236L464 216M1026 180L982 208M1026 226L982 208', C.ink, 5),
      '<g class="swing">',
      path(cloth.behind, C.ink),
      person,
      path(cloth.front, C.forest),
      line(cloth.stripes, C.leaf, 5),
      '</g>',
      `<ellipse cx="760" cy="592" rx="150" ry="11" fill="${C.ink}" opacity=".14"/>`,
      ...[put(708, 578, 0.84, 0, shoe()), put(782, 582, 0.84, 6, shoe())],
      agent({
        at: [446, 470],
        size: 1.04,
        arms: [
          [-50, -18, -86, -24],
          [46, 30, 54, 50],
        ],
        look: -4,
        hops: true,
      }),
      line(
        'M1236 566L1216 286M1300 566L1280 286M1233 526H1297M1229 474H1293M1225 422H1289M1221 370H1285M1218 322H1282',
        C.butterDark,
        9,
      ),
      put(
        1104,
        158,
        1,
        -8,
        rect(0, 0, 46, 46, 9, C.butter),
        text(23, 33, 'a', 28, C.ink, `${bold} ${middle}`),
      ),
      agent({
        at: [1240, 272],
        size: 0.94,
        arms: [
          [-54, -30, -92, -66],
          [40, 26, 36, 54],
        ],
        legs: [
          [-12, 70, -16, 98],
          [14, 60, 18, 94],
        ],
        look: -4,
      }),
      put(
        938,
        506,
        0.9,
        0,
        '<g class="hop">',
        parcel(-52, -142, 1),
        agent({
          at: [0, 0],
          tilt: -18,
          eyes: 'happy',
          legs: [
            [-34, 58, -50, 82],
            [30, 58, 22, 98],
          ],
          feet: [30, 0],
          arms: [
            [-54, -26, -46, -74],
            [52, -30, 38, -74],
          ],
        }),
        '</g>',
      ),
      path(
        'M612 56H928Q944 56 944 72V112Q944 128 928 128H666L626 164L640 128H612Q596 128 596 112V72Q596 56 612 56Z',
        C.white,
      ),
      text(770, 101, 'Order more matcha, please.', 25, C.ink, `${middle} ${strong}`),
    );
  },
);
/** One of the shoes under the hammock. */
const shoe = () =>
  path('M-13-16C-14-6-18 4-17 15H51C54 6 47-1 37-3C26-6 19-9 13-17Z', C.ink) +
  rect(-18, 13, 70, 8, 4, C.white);

/**
 * You own the key, Matcha's green arm types, and the agent sees nothing. The parts have names,
 * because a phone shows them one by one.
 */
export const vault = scene(
  1280,
  640,
  'Someone with an iced matcha holds a giant key next to a tea tin with a lock. A green arm grows out of the tin and types the password into a sign-in page. The agent wears a blindfold and holds a card that says: secret, github.',
  () => {
    const you: Person = { skin: TAN, hair: hair.curtain, colour: '#1C1513' };
    const key = put(
      436,
      0,
      1,
      0,
      shaded('M-12 210H12V520H-12Z', BUTTER, -8, 0),
      shaded('M10 430H54V456H10ZM10 480H40V506H10Z', BUTTER, 0, -7),
      `<g fill-rule="evenodd">`,
      path(
        'M0 96A58 58 0 1 1 0 212A58 58 0 1 1 0 96ZM0 126A28 28 0 1 0 0 182A28 28 0 1 0 0 126Z',
        C.butterDark,
      ),
      path(
        'M-5 92A58 58 0 1 1 -5 208A58 58 0 1 1 -5 92ZM-3 123A30 30 0 1 0 -3 183A30 30 0 1 0 -3 123Z',
        C.butter,
      ),
      '</g>',
    );
    const safe = put(
      512,
      128,
      1,
      0,
      shaded('M10 72H270V396Q270 412 254 412H26Q10 412 10 396Z', LEAF, -34, 0),
      path('M10 140H270V318H10Z', C.milk),
      `<path d="M236 140H270V318H236Z" fill="${C.ink}" opacity=".1"/>`,
      shaded('M12 0H268Q280 0 280 12V60Q280 72 268 72H12Q0 72 0 60V12Q0 0 12 0Z', GREEN, -34, 0),
      circle(140, 232, 66, C.butterDark),
      circle(136, 228, 63, C.butter),
      circle(136, 215, 16, C.ink),
      path('M128 220H144L150 258H122Z', C.ink),
    );
    const signIn = browser(
      { at: [986, 116], width: 262, height: 424, title: 'Sign in' },
      text(22, 84, 'User name', 19, SOFT),
      rect(22, 96, 218, 50, 10, C.pale),
      text(38, 129, 'ada', 23, C.ink, strong),
      text(22, 184, 'Password', 19, SOFT),
      rect(22, 196, 218, 50, 10, C.white, `stroke="${C.leaf}" stroke-width="4"`),
      ...[76, 97, 118, 139, 160, 181].map((x) => circle(x, 221, 7, C.ink)),
      button(22, 286, 218, 'Sign in'),
      bar(22, 364, 140),
    );
    const green = limb(
      [
        [748, 300, 30],
        [826, 196, 30],
        [924, 92, 28],
        [1054, 46, 26],
        [1170, 74, 24],
        [1230, 164, 21],
        [1217, 276, 15],
      ],
      { flat: true },
    );
    return draw(
      '<path id="vault-floor" d="M0 540H1280V640H0Z" fill="#C6B6FA"/>',
      '<g id="vault-plant">',
      leaf(96, 544, 250, -16),
      leaf(120, 544, 200, 14),
      leaf(70, 544, 170, -42),
      '</g><g id="vault-matcha">',
      `<ellipse cx="650" cy="546" rx="180" ry="12" fill="${C.ink}" opacity=".12"/>`,
      signIn,
      shaded(green, GREEN, 7, -9),
      hand('point', [1217, 278], 1.3, 120, GREEN),
      safe,
      '</g><g id="vault-agent">',
      agent({
        at: [878, 440],
        size: 1.06,
        eyes: 'blindfold',
        arms: [
          [-58, -6, -72, -46],
          [56, -8, 72, -46],
        ],
      }),
      put(
        878,
        366,
        1,
        -2,
        rect(-122, -30, 244, 54, 12, C.white, `stroke="${C.ink}" stroke-width="3"`),
        text(0, 5, '[secret: github]', 22, C.ink, `${middle} ${code}`),
      ),
      grip(801.68, 391, 1.05),
      grip(954.32, 391, 1.05),
      '</g><g id="vault-you">',
      iced(196, 200, 0.96, -4, 8),
      arm({
        shoulder: [286, 228],
        elbow: [230, 306],
        wrist: [200, 250],
        sleeve: [VIOLET[1], VIOLET[1]],
        skin: far(you.skin),
        hand: 'fist',
        size: 0.86,
      }),
      leg({
        hip: [292, 346],
        knee: [266, 436],
        ankle: [234, 526],
        trousers: [C.ink, '#081C17'],
        skin: you.skin[1],
        shoe: C.butterDark,
        size: 0.82,
      }),
      torso(VIOLET, [306, 190, 22], [302, 226, 43], [298, 290, 38], [301, 340, 40]),
      leg({
        hip: [306, 346],
        knee: [326, 440],
        ankle: [318, 526],
        trousers: NIGHT,
        skin: you.skin[0],
        shoe: C.butter,
        size: 0.82,
      }),
      head(you, { neck: [304, 192], size: 1.2, turn: 3 }),
      key,
      arm({
        shoulder: [320, 236],
        elbow: [366, 322],
        wrist: [424, 288],
        sleeve: VIOLET,
        skin: you.skin,
        hand: 'fist',
        turn: 8,
        size: 0.88,
      }),
      '</g>',
    );
  },
);

/** The agent asks you something, on your phone. */
export const phone = scene(
  760,
  640,
  'Someone in a backwards cap sits on a big green cushion and taps Unlock on a giant phone. The phone says: your agent asks, in home. Read the power bill.',
  () => {
    const you: Person = { skin: ROSY, hair: hair.under(GREEN), colour: '#7A4A2C' };
    const quiet = '#47594E';
    const screen = put(
      396,
      34,
      1,
      0,
      rect(14, 14, 336, 538, 48, C.ink, 'opacity=".14"'),
      rect(0, 0, 336, 538, 48, C.ink),
      rect(12, 12, 312, 514, 37, C.white),
      bar(118, 26, 100, 22, C.ink),
      text(36, 96, 'Your agent asks, in home', 21, quiet),
      text(36, 134, 'Read the power bill', 30, C.ink, bold),
      text(36, 184, 'What it may use', 21, quiet),
      rect(36, 198, 264, 60, 14, C.pale),
      rect(52, 213, 30, 30, 8, C.leaf),
      line('M59 228L66 235L76 221', C.white, 4.5),
      text(96, 237, 'power-company', 25, C.ink, strong),
      text(36, 294, 'The agent uses it', 21, quiet),
      text(36, 320, 'without seeing it.', 21, quiet),
      bar(36, 346, 264, 62, C.ink),
      text(168, 386, 'Unlock', 26, C.white, `${middle} ${bold}`),
      rect(37.5, 423, 261, 59, 29.5, 'none', `stroke="${C.ink}" stroke-width="3"`),
      text(168, 461, 'No', 26, C.ink, `${middle} ${bold}`),
    );
    return draw(
      leaf(56, 572, 330, -12),
      leaf(90, 572, 260, 16),
      leaf(28, 572, 220, -40),
      '<ellipse cx="384" cy="580" rx="392" ry="38" fill="#DDE8B4"/>',
      screen,
      leg({
        hip: [176, 438],
        knee: [282, 452],
        ankle: [276, 554],
        trousers: BUTTER_FAR,
        skin: you.skin[1],
        size: 0.84,
      }),
      shaded(
        'M52 520C40 440 100 420 178 424C262 424 316 446 306 520C300 580 62 584 52 520Z',
        GREEN,
        12,
        -16,
      ),
      torso(VIOLET, [166, 252, 22], [166, 290, 43], [168, 356, 39], [178, 424, 42]),
      leg({
        hip: [184, 434],
        knee: [306, 408],
        ankle: [350, 502],
        trousers: BUTTER,
        skin: you.skin[0],
        foot: 22,
        size: 0.84,
      }),
      head(you, { neck: [166, 254], size: 1.24, turn: 4 }),
      arm({
        shoulder: [180, 298],
        elbow: [288, 338],
        wrist: [424, 396],
        sleeve: VIOLET,
        short: true,
        skin: you.skin,
        hand: 'point',
        turn: -8,
        size: 0.88,
      }),
      iced(36, 516, 1.06, 0, 8),
    );
  },
);

/** The end of the page: a bowl of matcha each. */
export const toast = scene(700, 640, 'You and your agent raise a bowl of matcha together.', () => {
  const you: Person = { skin: WARM, hair: hair.fringe, colour: '#1C1513' };
  return draw(
    circle(340, 290, 270, C.white, 'opacity=".28"'),
    leaf(610, 566, 290, 16),
    leaf(640, 566, 220, 42),
    leaf(570, 566, 250, -6),
    leaf(36, 566, 260, -14),
    leaf(14, 566, 190, -44),
    path('M-2400 556H2400V660H-2400Z', C.matchaDark),
    arm({
      shoulder: [164, 252],
      elbow: [102, 316],
      wrist: [150, 366],
      sleeve: [C.lilacDark, C.lilacDark],
      skin: far(you.skin),
      hand: 'fist',
      size: 0.88,
    }),
    leg({
      hip: [172, 368],
      knee: [150, 458],
      ankle: [120, 544],
      trousers: ['#D8DEC6', '#C3CAAF'],
      skin: you.skin[1],
      size: 0.84,
    }),
    torso(LILAC, [186, 214, 22], [183, 252, 44], [177, 316, 39], [180, 364, 41]),
    leg({
      hip: [184, 368],
      knee: [208, 460],
      ankle: [202, 544],
      trousers: MILK,
      skin: you.skin[0],
      size: 0.84,
    }),
    head(you, { neck: [184, 216], size: 1.24, turn: 2, eyes: 'shut' }),
    bowl(352, 196, 0.86),
    arm({
      shoulder: [202, 260],
      elbow: [278, 330],
      wrist: [332, 240],
      sleeve: LILAC,
      skin: you.skin,
      hand: 'fist',
      turn: 10,
      size: 0.9,
    }),
    tin(424, 422, 1.14),
    agent({
      at: [482, 318],
      size: 1.06,
      eyes: 'happy',
      arms: [
        [-50, 6, -60, -52],
        [50, 28, 44, 54],
      ],
    }),
    bowl(420, 236, 0.6),
    grip(432, 266, 1.05),
    line('M398 150L394 120M424 158L440 132M372 156L354 134', C.white, 6),
  );
});

/** What a page shows a person: a lot. */
export const busy = scene(
  700,
  500,
  'A crowded shop page with adverts, a video and a cookie pop-up. A tired agent looks at it through a magnifying glass.',
  () => {
    const lines = (x: number, y: number, widths: number[], fill = '#DfE6D0', height = 11) =>
      draw(...widths.map((width, i) => bar(x, y + i * 21, width, height, fill)));
    const star = Array.from({ length: 24 }, (_, i) => {
      const [far, turn] = [i % 2 ? 43 : 54, (i * Math.PI) / 12];
      return `${(far * Math.cos(turn)).toFixed(1)},${(far * Math.sin(turn)).toFixed(1)}`;
    }).join(' ');
    const cookies = put(
      150,
      236,
      1,
      0,
      rect(8, 10, 262, 146, 14, C.ink, 'opacity=".2"'),
      rect(0, 0, 262, 146, 14, C.white, `stroke="${C.ink}" stroke-width="3"`),
      text(22, 42, 'We value your privacy', 21, C.ink, bold),
      lines(22, 58, [210, 180]),
      button(22, 96, 104, 'Accept', 36),
      bar(136, 96, 104, 36),
      text(188, 121, 'Options', 19, C.ink, middle),
    );
    const shop = browser(
      { at: [20, 24], width: 540, height: 452, bar: C.lilacDark, shadow: false },
      lines(24, 58, [90], C.ink, 14),
      ...[150, 222, 294, 366].map((x) => bar(x, 60, 56, 11, '#C9D3B8')),
      bar(446, 52, 70, 26, C.lilac),
      rect(24, 92, 492, 74, 10, C.butter),
      text(48, 142, 'Last chance! Ends today!', 29, C.ink, bold),
      rect(24, 182, 176, 176, 10, C.pale),
      tin(62, 200, 1.02),
      lines(218, 188, [120], C.ink, 14),
      lines(218, 216, [150, 132, 144, 90]),
      lines(24, 376, [170, 150, 176]),
      rect(392, 182, 124, 118, 10, C.lilac),
      circle(454, 241, 25, C.white),
      path('M446 227L470 241L446 255Z', C.ink),
      rect(392, 312, 124, 112, 10, C.leaf),
      lines(408, 330, [70, 90, 50], C.matcha),
      cookies,
      put(
        496,
        398,
        1,
        12,
        `<polygon points="${star}" fill="${C.ink}"/>`,
        text(0, 8, '-20%', 24, C.butter, `${middle} ${bold}`),
      ),
    );
    return draw(
      shop,
      agent({
        at: [612, 378],
        size: 1.08,
        eyes: 'tired',
        limbs: C.milk,
        arms: [
          [-54, 4, -78, -34],
          [44, 30, 48, 56],
        ],
        look: -4,
      }),
      put(
        486,
        296,
        1,
        -42,
        line('M0 44V92', C.butter, 13),
        circle(0, 0, 43, C.white, 'opacity=".45"'),
        circle(0, 0, 43, 'none', `stroke="${C.butter}" stroke-width="10"`),
      ),
      grip(528, 341, 1.1),
    );
  },
);

/** The same agent, with short text to stand on. */
export const calm = scene(180, 190, '', () =>
  agent({
    at: [90, 92],
    eyes: 'happy',
    limbs: C.milk,
    legs: [
      [-20, 58, -24, 84],
      [20, 54, 44, 84],
    ],
    arms: [
      [-52, 20, -34, 40],
      [50, -20, 54, -64],
    ],
  }),
);

/** Fifty pages with a pointer on each. They look mixed, but they are the same every time. */
export const fifty = scene(
  744,
  470,
  'Fifty small web pages in rows, each with its own coral pointer.',
  () => {
    const tints = [C.lilac, C.matcha, C.leaf, C.butter, C.forest];
    const lines = (d: string) => line(d, GREY, 4);
    const kinds = [
      (tint: string) =>
        rect(7, 22, 24, 24, 4, tint) + lines('M36 25H56M36 34H52M36 43H56M8 55H56M8 64H44'),
      (tint: string) => rect(7, 21, 50, 22, 4, tint) + lines('M9 52H55M9 62H40'),
      (tint: string) => lines('M9 26H40M9 36H55M9 46H50') + rect(7, 54, 28, 12, 6, tint),
      (tint: string) => circle(20, 34, 11, tint) + lines('M38 28H56M38 38H52M9 54H55M9 64H36'),
    ];
    return draw(
      ...Array.from({ length: 50 }, (_, i) => {
        const row = Math.floor(i / 10);
        const [x, y] = [(i % 10) * 74 + 6, row * 92 + 8];
        const tint = tints[(i * 7 + row * 3) % 5] ?? '';
        const top = [12, 25, 38].includes(i) ? C.leaf : C.ink;
        return (
          put(
            x,
            y,
            1,
            0,
            rect(0, 0, 64, 76, 8, C.white),
            path('M0 14V8A8 8 0 0 1 8 0H56A8 8 0 0 1 64 8V14Z', top),
            kinds[(i * 5 + row) % 4]?.(tint) ?? '',
          ) +
          put(
            x + 30 + ((i * 13) % 22),
            y + 40 + ((i * 17) % 20),
            0.17,
            -20,
            `<g class="pointer" style="--i:${(i * 7) % 50}" stroke-linejoin="round">`,
            pointer(C.white, 56),
            pointer(C.coral, 22),
            '</g>',
          )
        );
      }),
    );
  },
);

/** The agent looks over the top edge of a card, and holds on to it. */
const peek = (eyes: 'open' | 'happy', look: number) => {
  const edge = id('p');
  return draw(
    `<clipPath id="${edge}"><path d="M-40-40H220V110H-40Z"/></clipPath><g clip-path="url(#${edge})">`,
    agent({ at: [80, 80], eyes, look, arms: [], legs: [] }),
    '</g>',
    line('M56 90Q39 76 22 108', C.ink, 8),
    grip(22, 110, 1.1),
    line('M104 90Q121 76 138 108', C.ink, 8),
    grip(138, 110, 1.1),
  );
};
export const holder = scene(160, 124, '', () => peek('happy', 0));
export const typist = scene(160, 124, '', () => peek('open', -3));

/* One box for each job */

export const issues = scene(400, 294, '', () => {
  const issue = (y: number, title: number, more: number, done: boolean) =>
    draw(
      circle(36, y, 14, done ? C.leaf : C.pale),
      done ? line(`M29 ${y}L34 ${y + 5}L43 ${y - 6}`, C.white, 4) : '',
      rect(62, y - 12, title, 10, 5, C.ink, 'opacity=".75"'),
      bar(62, y + 4, more, 8, GREY),
    );
  return draw(
    browser(
      { at: [22, 34], width: 256, height: 216, barHeight: 34, shadow: false },
      issue(68, 150, 96, true),
      issue(120, 120, 140, true),
      issue(172, 160, 80, false),
    ),
    agent({
      at: [322, 188],
      size: 0.98,
      arms: [
        [-56, 10, -76, 4],
        [46, 30, 48, 54],
      ],
      look: -4,
    }),
    put(240, 188, 1, -128, rect(-6, -46, 13, 62, 3, C.butter), path('M-6 16H7L.5 32Z', C.ink)),
    grip(247, 192),
  );
});

export const supplies = scene(400, 262, '', () =>
  draw(
    tin(208, 72, 0.72),
    tin(272, 60, 0.82, C.lilacPale),
    parcel(228, 98, 0.8),
    line(
      'M136 92H164L192 206H342L360 118H172M190 170H350M222 120L230 204M268 120V204M314 120L306 204',
      C.ink,
      7,
    ),
    ...[212, 324].map((x) => circle(x, 236, 17, C.ink) + circle(x, 236, 6, C.white)),
    agent({
      at: [76, 152],
      flip: true,
      tilt: -22,
      eyes: 'happy',
      arms: [
        [-46, -26, -62, -58],
        [44, 34, 30, 44],
      ],
      legs: [
        [-26, 58, -28, 100],
        [30, 58, 52, 82],
      ],
      feet: [0, -40],
    }),
  ),
);

export const prices = scene(400, 285, '', () => {
  const tag = (x: number, y: number, price: string, turn: number, fill: string) =>
    put(
      x,
      y,
      1,
      turn,
      line(`M0-6V${8 - y}`, C.ink, 3.5),
      path('M0-14L38 12V92Q38 100 30 100H-30Q-38 100-38 92V12Z', fill),
      circle(0, 12, 6.5, C.ink),
      text(0, 66, price, 28, C.ink, `${middle} ${bold}`),
    );
  return draw(
    line('M14 6H292', C.ink, 7),
    tag(58, 72, '$31', -5, C.white),
    tag(150, 96, '$24', 3, C.white),
    tag(242, 74, '$19', -3, C.butter),
    agent({
      at: [340, 184],
      size: 0.94,
      eyes: 'happy',
      arms: [
        [-50, -10, -62, -34],
        [46, 30, 48, 54],
      ],
      look: -4,
    }),
  );
});

export const bill = scene(400, 291, '', () => {
  const row = (y: number, width: number) => bar(20, y, width, 9, GREY) + bar(134, y, 24, 9, GREY);
  return draw(
    put(
      66,
      22,
      1,
      -4,
      path('M0 0H176V236L154 222L132 236L110 222L88 236L66 222L44 236L22 222L0 236Z', C.white),
      text(20, 42, 'Bill', 26, C.ink, bold),
      row(70, 90),
      row(94, 74),
      row(118, 100),
      `<path d="M20 146H158" stroke="${C.ink}" stroke-width="3"/>`,
      text(20, 182, 'Total', 22, C.ink, strong),
      text(158, 182, '$61', 22, C.ink, `text-anchor="end" ${bold}`),
    ),
    agent({
      at: [312, 182],
      arms: [
        [-52, 30, -70, 34],
        [46, -6, 50, -44],
      ],
      look: -5,
    }),
    // an open lock
    put(
      366,
      94,
      1,
      8,
      line('M-15 0V-16A15 15 0 0 1 14-22', C.ink, 7),
      rect(-24, -2, 48, 40, 9, C.white),
      circle(0, 14, 5.5, C.ink),
      line('M0 14V25', C.ink, 5),
    ),
  );
});

/* Three ways to connect an agent */

export const laptop = scene(400, 280, '', () =>
  draw(
    ground(200, 258, 196),
    rect(44, 52, 280, 178, 14, C.ink),
    rect(56, 64, 256, 154, 6, C.forest),
    text(86, 106, '$ matcha docs', 20, C.matcha, code),
    bar(86, 124, 120, 8, C.leaf),
    bar(86, 142, 86, 8, C.leaf),
    bar(86, 160, 104, 8, C.leaf),
    shaded('M28 228H368L382 250Q382 256 376 256H20Q14 256 14 250Z', ['#DDE3CB', '#B9C2A2'], 0, -9),
    agent({
      at: [312, 146],
      eyes: 'happy',
      legs: [
        [-16, 56, -20, 82],
        [16, 56, 22, 82],
      ],
      arms: [
        [-50, 16, -34, 38],
        [52, -20, 54, -66],
      ],
    }),
  ),
);

export const server = scene(400, 280, '', () => {
  const shelf = (y: number, light: string) =>
    draw(
      rect(42, y, 118, 40, 7, C.ink),
      circle(60, y + 20, 6, C.matcha),
      circle(78, y + 20, 6, light),
      line(`M100 ${y + 14}H146M100 ${y + 26}H146`, C.leaf, 5),
    );
  const holdsKey = (x: number, eyes: 'open' | 'happy') =>
    agent({
      at: [x, 178],
      size: 0.8,
      eyes,
      look: -3,
      arms: [
        [-50, 4, -50, -36],
        [42, 32, 44, 54],
      ],
    }) +
    put(
      x - 40,
      128,
      1,
      -14,
      circle(0, -12, 13, 'none', `stroke="${C.butter}" stroke-width="8"`),
      line('M0 2V38M0 26H12M0 36H9', C.butter, 8),
    );
  return draw(
    ground(206, 262, 200),
    shaded('M40 34H176Q186 34 186 44V256H30V44Q30 34 40 34Z', [C.forest, C.ink], -14, 0),
    shelf(52, C.matcha),
    shelf(102, C.butter),
    shelf(152, C.matcha),
    shelf(202, C.matcha),
    holdsKey(242, 'happy'),
    holdsKey(338, 'open'),
  );
});

export const plug = scene(400, 280, '', () =>
  draw(
    ground(250, 258, 150),
    rect(34, 70, 112, 132, 22, C.white, `stroke="${C.ink}" stroke-width="6"`),
    rect(66, 112, 13, 34, 6, C.ink),
    rect(101, 112, 13, 34, 6, C.ink),
    text(90, 180, 'MCP', 20, C.ink, `${middle} ${bold}`),
    line('M262 130C320 130 300 250 360 236C390 228 372 176 400 172', C.ink, 9),
    put(
      222,
      128,
      1,
      0,
      path('M-34-15H-4V-5H-34ZM-34 7H-4V17H-34Z', C.butterDark),
      path('M-6-28H26Q42-28 42 0T26 28H-6Z', C.ink),
    ),
    agent({
      at: [292, 158],
      size: 1.02,
      tilt: -22,
      eyes: 'happy',
      arms: [
        [-46, -34, -62, -28],
        [36, 30, -14, 6],
      ],
      behind: true,
      legs: [
        [-26, 60, -40, 88],
        [30, 58, 34, 96],
      ],
    }),
    grip(229, 129),
  ),
);

/** What works, what is next and what comes later, on one branch. */
export const branch = scene(
  1240,
  640,
  'Someone waters a tea plant, an iced matcha in the other hand. Its branch has big leaves first, then small ones, then dotted outlines of leaves to come.',
  () => {
    const you: Person = { skin: ROSY, hair: hair.side, colour: '#A9743F' };
    const bud = (x: number, y: number, turn: number) =>
      put(
        x,
        y,
        1,
        turn,
        line('M0 0C-26-16-22-48 0-66C22-48 26-16 0 0Z', C.leaf, 4, 'stroke-dasharray="7 8"'),
      );
    const can = put(
      292,
      262,
      1,
      16,
      shaded('M-34-34H40V34Q40 42 32 42H-26Q-34 42-34 34Z', NIGHT, -10, 0),
      line('M-34-18C-74-22-74 26-34 24', C.ink, 9),
      line('M38 18L96-26', NIGHT[0], 13),
      path('M84-40L112-20L104-10L78-30Z', C.ink),
    );
    const drop = (x: number, y: number) => `<ellipse cx="${x}" cy="${y}" rx="4" ry="8"/>`;
    return draw(
      path('M0 556H1240V640H0Z', '#C9DE82'),
      line(
        'M356 470C352 390 372 330 440 300C560 246 700 330 860 262C960 220 1040 214 1190 190',
        '#5B7A34',
        13,
      ),
      leaf(430, 306, 150, -38),
      leaf(470, 290, 170, 6),
      leaf(520, 278, 150, 44),
      leaf(560, 280, 120, 150, YOUNG),
      leaf(462, 296, 110, 168, YOUNG),
      leaf(610, 292, 150, 14),
      leaf(740, 304, 96, -20, YOUNG),
      leaf(800, 288, 104, 22, YOUNG),
      leaf(856, 264, 84, 58, YOUNG),
      bud(1010, 220, -16),
      bud(1090, 206, 14),
      bud(1186, 190, 48),
      shaded('M288 466H424L408 566Q406 574 396 574H316Q306 574 304 566Z', VIOLET, -14, 0),
      rect(278, 448, 156, 30, 8, C.lilac),
      iced(58, 226, 0.96, -4, 8),
      arm({
        shoulder: [138, 262],
        elbow: [88, 336],
        wrist: [62, 276],
        sleeve: [VIOLET[1], VIOLET[1]],
        short: true,
        skin: far(you.skin),
        hand: 'fist',
        size: 0.86,
      }),
      leg({
        hip: [132, 378],
        knee: [106, 466],
        ankle: [78, 554],
        trousers: BUTTER_FAR,
        skin: you.skin[1],
        size: 0.82,
      }),
      torso(VIOLET, [150, 226, 22], [147, 264, 43], [141, 326, 38], [141, 374, 40]),
      leg({
        hip: [145, 378],
        knee: [172, 470],
        ankle: [164, 554],
        trousers: BUTTER,
        skin: you.skin[0],
        size: 0.82,
      }),
      can,
      `<g class="drops" fill="${C.white}">${drop(398, 306)}${drop(386, 338)}${drop(404, 356)}${drop(388, 390)}</g>`,
      head(you, { neck: [148, 228], size: 1.22, turn: 8 }),
      arm({
        shoulder: [164, 270],
        elbow: [204, 344],
        wrist: [262, 288],
        sleeve: VIOLET,
        short: true,
        skin: you.skin,
        hand: 'fist',
        turn: 10,
        size: 0.88,
      }),
    );
  },
);

/* You and your agent, next to what you say */

export const bust = scene(170, 144, '', () =>
  put(
    0,
    18,
    1,
    0,
    torso(VIOLET, [84, 104, 22], [80, 150, 46], [80, 210, 46]),
    head({ skin: FAIR, hair: hair.curls, colour: '#C8662E' }, { neck: [84, 108], size: 1.02 }),
  ),
);

export const speaker = scene(190, 214, '', () =>
  draw(
    torso(VIOLET, [84, 146, 24], [80, 196, 50], [80, 260, 50]),
    head(
      { skin: WARM, hair: hair.fringe, colour: '#1C1513' },
      { neck: [84, 150], size: 1.24, talks: true, headphones: C.butter },
    ),
    iced(162, 128, 0.98, 6, -6),
    arm({
      shoulder: [96, 202],
      elbow: [134, 268],
      wrist: [158, 178],
      sleeve: VIOLET,
      skin: WARM,
      hand: 'fist',
      size: 0.88,
    }),
  ),
);

export const listener = scene(180, 199, '', () =>
  agent({
    at: [90, 92],
    eyes: 'happy',
    look: -5,
    arms: [
      [-50, 0, -40, -30],
      [46, 30, 48, 54],
    ],
  }),
);

export const chopsticks = scene(320, 52, '', () =>
  draw(
    path('M0 20L300 6Q306 6 306 11T300 16L2 26Z', C.ink),
    path('M10 40L306 36Q312 36 312 41T306 46L12 46Z', C.ink),
    path(
      'M236 9L300 6Q306 6 306 11T300 16L237 18.5ZM240 37L306 36Q312 36 312 41T306 46H241Z',
      C.lilacDark,
    ),
  ),
);
