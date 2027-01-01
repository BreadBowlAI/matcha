// Fills a new Ghost, the way that its own pages would: 1,300 members, 1,300 tags and 1,300 posts.
// fill-ghost.mjs <site url>
const [, , site] = process.argv;
const api = `${site}/ghost/api/admin`;
let cookie = '';
async function ask(method, path, body) {
  const headers = {
    'content-type': 'application/json',
    origin: site,
    cookie,
    'accept-version': 'v6.0',
  };
  const answer = await fetch(api + path, { method, headers, body: JSON.stringify(body) });
  cookie = answer.headers.getSetCookie()[0]?.split(';')[0] ?? cookie;
  const text = await answer.text();
  if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${text.slice(0, 500)}`);
  return /^[{[]/.test(text) ? JSON.parse(text) : text;
}

/** The same ones each time. */
let seed = 20270101;
const below = (most) => {
  seed = (seed * 48271) % 2147483647;
  return seed % most;
};
const pick = (list) => list[below(list.length)];
const towns = ['Lund', 'Porto', 'Graz', 'Leeds', 'Turin', 'Bergen'];
const first = [
  'Mira',
  'Tomas',
  'Ines',
  'Jakob',
  'Lena',
  'Omar',
  'Paula',
  'Nils',
  'Rosa',
  'Viktor',
  'Hanna',
  'Emil',
];
const last = [
  'Silva',
  'Novak',
  'Haas',
  'Lindt',
  'Moreau',
  'Costa',
  'Weiss',
  'Falk',
  'Brandt',
  'Rossi',
  'Keller',
];
const how = [
  'Growing',
  'Saving',
  'Drying',
  'Painting',
  'Trading',
  'Measuring',
  'Mapping',
  'Moving',
  'Naming',
];
const what = [
  'old roses',
  'wild garlic',
  'city trees',
  'green roofs',
  'tea plants',
  'moss',
  'pear trees',
  'ferns',
];

const account = { name: 'Ada Berg', email: 'ada@example.org', password: 'tea-and-toast-42' };
await ask('POST', '/authentication/setup/', {
  setup: [{ ...account, blogTitle: 'Garden Letters' }],
});
await ask('POST', '/session/', { username: account.email, password: account.password });

/** A few at the same time. */
async function each(count, work) {
  let at = 0;
  const go = async () => {
    while (at < count) await work(++at);
  };
  await Promise.all([1, 2, 3, 4].map(go));
}
const tags = Array.from({ length: 1300 }, (_, at) => ({
  ...{ name: `${pick(what)} ${at + 1}`, slug: `${pick(what).replace(' ', '-')}-${at + 1}` },
  description: `Letters about ${pick(what)}, from ${pick(towns)} and week ${1 + below(52)}.`,
}));
await each(tags.length, (at) => ask('POST', '/tags/', { tags: [tags[at - 1]] }));
const members = Array.from({ length: 1300 }, (_, at) => ({
  ...{ name: `${pick(first)} ${pick(last)}`, email: `reader${at + 1}@example.org` },
  note: `Met in ${pick(towns)}, likes ${pick(what)}.`,
}));
await each(members.length, (at) =>
  ask('POST', '/members/?send_email=false', { members: [members[at - 1]] }),
);
const line = (text) => ({
  ...{
    children: [
      { detail: 0, format: 0, mode: 'normal', style: '', text, type: 'extended-text', version: 1 },
    ],
  },
  ...{ direction: 'ltr', format: '', indent: 0, type: 'paragraph', version: 1 },
});
const posts = Array.from({ length: 1300 }, (_, at) => {
  const root = { type: 'root', version: 1, direction: 'ltr', format: '', indent: 0 };
  const children = [
    line(`${pick(first)} wrote from ${pick(towns)}.`),
    line(`It was week ${1 + below(52)}, and all about ${pick(what)}.`),
  ];
  return {
    ...{
      title: `${pick(how)} ${pick(what)}, part ${at + 1}`,
      lexical: JSON.stringify({ root: { ...root, children } }),
    },
    custom_excerpt: `What ${pick(first)} knows about ${pick(what)}.`,
    ...{
      tags: [{ slug: tags[below(tags.length)].slug }],
      status: below(3) ? 'published' : 'draft',
    },
  };
});
await each(posts.length, (at) => ask('POST', '/posts/', { posts: [posts[at - 1]] }));
console.log(`${members.length} members, ${tags.length} tags, ${posts.length} posts`);
