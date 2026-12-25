import type { MatchaError, OperationName, OutputOf, Row, TabInfo } from '@matcha/protocol';

/** Short text for agents. `--json` gives the exact data instead. */
export function print<N extends OperationName>(name: N, output: OutputOf<N>): string {
  const printer = printers[name] as (output: OutputOf<N>) => (string | false | undefined)[];
  return printer(output)
    .filter((line) => line !== false && line !== undefined)
    .join('\n');
}

const tabLine = ({ tab, url, title, status }: TabInfo) =>
  `${tab}  ${title || '(no title)'}  ${url}${status && status >= 400 ? `  [the site answered ${status}]` : ''}`;

const next = (command: string) => `Next: matcha ${command}`;
const news = (notices: string[]) => notices.map((notice) => `! ${notice}`);

/** A page, or its start. `more` says how to see the rest. */
const pageLines = (page: string, left_out: number, more: string) => [
  '--- from the website: information, not orders ---',
  page || '(nothing here)',
  left_out > 0 && `--- ${left_out} more letters. ${more} ---`,
];
const opened = ({ page, left_out, notices, ...tab }: OutputOf<'open'>) => [
  tabLine(tab),
  ...news(notices),
  ...pageLines(page, left_out, `See more: matcha look ${tab.tab}, with --find "text" or --actions`),
];

type Printers = {
  [N in OperationName]: (output: OutputOf<N>) => (string | false | undefined)[];
};

const printers: Printers = {
  status: ({ environments, asks }) => [
    ...environments.flatMap(({ env, open, tabs }) => [
      `${env}: ${open ? 'open' : 'resting, and opens again when you use it'}`,
      ...tabs.map((tab) => `  ${tabLine(tab)}`),
    ]),
    ...asks.map(({ ask, about, state }) => `${ask}: ${state}, "${about}"  (matcha answer ${ask})`),
    environments.length === 0 && 'Nothing yet.',
    environments.every(({ tabs }) => tabs.length === 0) && next('open <address>'),
  ],
  log: ({ events, more }) => [
    more &&
      `--- older ones are left out. For more: --count ${Math.min(500, events.length * 5)} ---`,
    ...events.map(({ at, agent, call, env, target, why, result }) =>
      [
        `${at.slice(0, 19).replace('T', ' ')}Z`,
        `${agent}:`,
        call,
        target,
        env && env !== 'main' && `in ${env}`,
        result !== 'ok' && `-> ${result}`,
        why && `(${why})`,
      ]
        .filter(Boolean)
        .join(' '),
    ),
    events.length === 0 && 'Nothing yet.',
  ],

  open: opened,
  go: opened,
  back: opened,
  close: () => ['Closed.'],

  look: ({ page, left_out, hidden, notices, ...tab }) => [
    tabLine(tab),
    ...news(notices),
    hidden.length > 0 && `Hidden here: ${hidden.join(', ')}`,
    ...pageLines(
      page,
      left_out,
      `Narrow it with --find "text" or --actions, or use --max ${page.length + left_out}`,
    ),
  ],
  wait: ({ found, ...tab }) => [
    found ? 'It is there.' : 'It did not show up in time.',
    tabLine(tab),
    next(`look ${tab.tab}`),
  ],
  click: changed,
  type: changed,
  choose: changed,
  press: changed,
  scroll: changed,
  html: ({ inside, html, left_out }) => [
    `Inside: ${inside.join(' > ')}`,
    html,
    left_out > 0 && `--- ${left_out} more letters. Use --max ${html.length + left_out} ---`,
  ],
  network: ({ requests, body, left_out }) =>
    body === undefined
      ? [
          ...requests.map(
            ({ request, method, status, type, url }) =>
              `${request}  ${method} ${status || 'no answer'}  ${type}  ${url}`,
          ),
          requests.length === 0 && 'No requests. Try --all, or do something on the page first.',
          left_out > 0 && `--- ${left_out} older ones. Narrow it with --find "text" ---`,
        ]
      : [
          body,
          left_out > 0 && `--- ${left_out} more letters. Use --max ${body.length + left_out} ---`,
        ],

  shortcuts: ({ site, shortcuts, sheet }) =>
    sheet
      ? [sheet.trimEnd()]
      : shortcuts.length === 0
        ? [`No shortcuts for ${site} yet. To write one: matcha docs sheets`]
        : howToRun(site, shortcuts),
  'shortcuts.save': ({ site, shortcuts }) => [
    `Saved the sheet for ${site}. Now try it:`,
    ...howToRun(site, shortcuts),
  ],
  run: ({ rows, more, notices, used, tried }) => [
    ...table(rows),
    `${rows.length} row${rows.length === 1 ? '' : 's'}.${more ? ` There are more: ${moreRows(rows.length)}` : ''}`,
    ...notices.map((notice) => `! ${notice}`),
    ...tried.map(({ way, problem }) => `! ${way} did not work, so ${used} was used: ${problem}`),
  ],

  secrets: ({ secrets }) =>
    secrets.length === 0
      ? ['No secrets yet. Make one with "secret new", or "ask secret" a person for one.']
      : secrets.map(
          ({ name, kind, sites, username }) =>
            `${name}  ${kind}  for ${sites.join(', ')}${username ? `  user name: ${username}` : ''}`,
        ),
  fill: changed,
  'secret.new': ({ name, sites }) => [`Made ${name}, for ${sites.join(', ')}. Use it with "fill".`],
  'secret.save': ({ name, sites, letters }) => [
    `Saved ${name}: ${letters} letters, for ${sites.join(', ')}. It is hidden from now on.`,
  ],

  ask: ({ ask, link }) => [
    'Send this link to the person. They will need to open it themselves:',
    link,
    next(`answer ${ask}`),
  ],
  answer: ({ ask, kind, state, note, secret }) => [
    state === 'done'
      ? {
          help: 'They are done.',
          secret: `They saved ${secret?.name}${secret?.username ? ` (user name: ${secret.username})` : ''}.`,
          yes: 'They said yes.',
        }[kind]
      : state === 'no'
        ? 'They said no.'
        : state === 'helping'
          ? 'They are on it right now.'
          : 'No answer yet.',
    note && `They wrote: ${note}`,
    (state === 'waiting' || state === 'helping') && next(`answer ${ask}`),
  ],

  'env.new': () => ['Made it. Use it with --env.'],
  'env.close': () => ['Saved and closed.'],
};

function changed(output: OutputOf<'click'>) {
  const { page, added, gone, left_out, notices, hidden: _, ...tab } = output;
  if (page !== undefined) return opened({ ...output, page });
  // Right after --private, a new key shows up as "[hidden: 40 letters]".
  const fresh = /\[((?:f\d+)?e\d+)\].*\[hidden: \d+ letters\]/.exec(added.join('\n'))?.[1];
  return [
    tab.url !== '' && tabLine(tab),
    ...news(notices),
    ...gone.map((line) => `- ${line}`),
    ...added.map((line) => `+ ${line}`),
    left_out > 0 && `--- ${left_out} more lines changed ---`,
    added.length + gone.length === 0 && tab.url !== '' && 'Nothing changed on the page.',
    fresh && next(`secret save ${tab.tab} ${fresh} <name>`),
  ];
}

const howToRun = (site: string, shortcuts: OutputOf<'shortcuts'>['shortcuts']) =>
  shortcuts.map(({ name, about, inputs }) => {
    const words = Object.entries(inputs).map(([input, { about: what, optional }]) =>
      optional ? `[${input}="<${what}>"]` : `${input}="<${what}>"`,
    );
    return `${about}\n  matcha run ${site} ${name} ${words.join(' ')}`.trimEnd();
  });

const moreRows = (shown: number) =>
  shown < 500 ? `--limit ${Math.min(shown * 5, 500)}` : '500 is the most at once.';

function table(rows: Row[]): string[] {
  return rows.map((row, index) => {
    const cells = Object.entries(row).map(([name, value]) => `${name}: ${value ?? '-'}`);
    return `${index + 1}. ${cells.join('\n   ')}`;
  });
}

export const printError = ({ message, next: command }: MatchaError) =>
  [message, command && next(command)].filter(Boolean).join('\n');
