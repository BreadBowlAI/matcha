// The same questions with nothing around them: how fast is the site itself? Nobody can be faster than this.
// alone.mjs <site url> <file with the sign-in> <file|read> <rows.json> <how many at once>
import { readFileSync } from 'node:fs';

const [, , url, state, job, table, atOnce] = process.argv;
const rows = JSON.parse(readFileSync(table, 'utf8'));
const { cookies } = JSON.parse(readFileSync(state, 'utf8'));
const cookie = cookies.map(({ name, value }) => `${name}=${value}`).join('; ');

async function ask({ repo, number, title, text }) {
  const at = `${url}/northwind/${repo}/issues`;
  if (job === 'read') return fetch(`${at}/${number}`, { headers: { cookie } });
  const body = new FormData();
  const empty = ['ref', 'search', 'label_ids', 'project_ids', 'assignee_ids'];
  for (const name of empty) body.set(name, '');
  body.set('milestone_id', '0');
  body.set('title', title);
  body.set('content', text);
  const headers = { cookie, origin: url, 'x-gitea-fetch-action': '1' };
  return fetch(`${at}/new`, { method: 'POST', body, headers });
}

let next = 0;
const started = performance.now();
await Promise.all(
  Array.from({ length: Number(atOnce) }, async () => {
    while (next < rows.length) {
      const answer = await ask(rows[next++]);
      if (!answer.ok) throw new Error(`${answer.status} ${await answer.text()}`);
      await answer.text();
    }
  }),
);
console.log(Math.round(performance.now() - started));
