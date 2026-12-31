// Serves MiniWoB++ the way that BrowserGym 0.14.3 sets it up: the words of the task are not on the page but in the prompt, and there
// is time enough. It writes down the reward that each page gives itself, and only the first one of a page counts.
// serve.mjs <folder with the pages> <file to write the rewards in> <port>
import { appendFile, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';

const [, , root, told, port] = process.argv;
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  ...{ '.css': 'text/css', '.png': 'image/png', '.gif': 'image/gif', '.jpg': 'image/jpeg' },
};

/** Runs in the page. `core` and the names in capitals are of MiniWoB++. */
function prepare(seed, run) {
  /* global core, WOB_EPISODE_ID, WOB_RAW_REWARD_GLOBAL, WOB_REWARD_REASON */
  const ids = ['reward-display', 'click-canvas', 'sync-task-cover'];
  const taken = {};
  let words;
  const query = () => document.getElementById('query');
  const takeAway = () => {
    core.clearTimer();
    document.body.removeEventListener('click', core.canvasDrawClick);
    words = query().innerHTML;
    query().innerHTML = '';
    for (const id of ids) {
      const element = document.getElementById(id);
      if (!element) continue;
      element.remove();
      taken[id] = element;
    }
  };
  const bringBack = () => {
    query().innerHTML = words;
    for (const id in taken) document.body.appendChild(taken[id]);
    core.createDisplay();
  };
  const tell = (what) => navigator.sendBeacon('/told', JSON.stringify({ run, ...what }));
  const { endEpisode, startEpisodeReal, getUtterance } = core;
  core.endEpisode = (reward, time, why) => {
    const was = WOB_EPISODE_ID;
    bringBack();
    endEpisode(reward, time, why);
    takeAway();
    if (WOB_EPISODE_ID !== was) tell({ raw: WOB_RAW_REWARD_GLOBAL, why: WOB_REWARD_REASON });
  };
  core.startEpisodeReal = () => {
    bringBack();
    startEpisodeReal();
    takeAway();
  };
  takeAway();
  Math.seedrandom(seed);
  core.EPISODE_MAX_TIME = 1_000_000;
  core.startEpisodeReal();
  bringBack();
  const said = getUtterance();
  takeAway();
  window.__goal = typeof said === 'object' ? said.utterance : said;
  tell({ goal: window.__goal });
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname === '/told') {
    let body = '';
    for await (const part of request) body += part;
    await appendFile(told, `${JSON.stringify({ at: Date.now(), ...JSON.parse(body) })}\n`);
    return response.end();
  }
  if (url.pathname === '/blank') {
    response.setHeader('content-type', 'text/html');
    return response.end('<title>Blank</title>');
  }
  try {
    const file = join(root, normalize(url.pathname));
    let body = await readFile(file);
    response.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream');
    response.setHeader('cache-control', 'no-store');
    const run = url.searchParams.get('run');
    if (run !== null && extname(file) === '.html') {
      const how = `${Number(url.searchParams.get('seed'))}, ${JSON.stringify(run)}`;
      const script = `<script>addEventListener('load', () => (${prepare})(${how}));</script>`;
      body = String(body).replace(/<\/head>/i, () => `${script}</head>`);
    }
    response.end(body);
  } catch {
    response.statusCode = 404;
    response.end('There is no such page.');
  }
});
server.listen(Number(port), '127.0.0.1');
