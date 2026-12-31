import type { ServerResponse } from 'node:http';

/** The smallest PDF that opens: one empty page. */
export const PAPER = `%PDF-1.1
1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj
2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1>> endobj
3 0 obj <</Type /Page /Parent 2 0 R /MediaBox [0 0 200 200]>> endobj
trailer <</Root 1 0 R>>
%%EOF`;

/** What "Report" gives. */
export const REPORT = 'name,sold\nTea,12\nMug,3\n';

interface Asked {
  url: URL;
  method: string;
  response: ServerResponse;
  page: (title: string, body: string) => void;
}

/** All the ways in which sites give files, and take them. */
export async function answerFiles({ url, method, response, page }: Asked): Promise<void> {
  const query = url.searchParams.get('q') ?? '';
  const send = (type: string, shown: string, body: string | Buffer, status = 200) => {
    response.writeHead(status, {
      'content-type': type,
      ...(shown && { 'content-disposition': shown }),
      'content-length': Buffer.byteLength(body),
    });
    response.end(body);
  };
  switch (url.pathname) {
    case '/files':
      return page('Files', FILES);
    case '/files/report.csv':
      return send('text/csv', 'attachment; filename="report.csv"', REPORT);
    case '/files/paper':
      return send('application/pdf', 'inline; filename="paper 1.pdf"', PAPER);
    case '/files/print':
      if (method !== 'POST') return page('Print', '<p>Nothing to print</p>');
      return send('application/pdf', 'inline; filename="printed.pdf"', PAPER);
    case '/files/data.json':
      return send('application/json', '', '{"tea":12}');
    case '/files/keys.txt':
      return send('text/plain', 'attachment; filename="keys.txt"', `The key is ${query}.\n`);
    // Packed, as far as anyone can tell from the outside.
    case '/files/credentials.csv':
      return send('text/csv', 'attachment; filename="credentials.csv"', CREDENTIALS);
    case '/files/keys.bin': {
      const body = Buffer.concat([Buffer.from([0, 255, 254, 1]), Buffer.from(query)]);
      return send('application/octet-stream', 'attachment; filename="keys.bin"', body);
    }
    case '/files/big.bin':
      return send('application/octet-stream', 'attachment; filename="big.bin"', Buffer.alloc(51e6));
    case '/files/slow.csv':
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      return send('text/csv', 'attachment; filename="slow.csv"', REPORT);
    case '/files/about':
      return page('About', '<p>All about files</p>');
    case '/files/gone':
      response.writeHead(404, { 'content-type': 'text/html' });
      response.end('<title>Gone</title><p>There is nothing here</p>');
      return;
    // Like the ones that check if you are a robot: they never stop doing something.
    case '/files/restless':
      response.writeHead(Number(query), { 'content-type': 'text/html' });
      response.end(`<title>Restless</title><p id="dots"></p>
        <script>setInterval(() => dots.replaceChildren(document.createElement('i')), 200)</script>`);
      return;
    case '/files/soon':
      return page(
        'Soon',
        `<p>Your download starts in a moment</p>
         <script>setTimeout(() => { location = '/files/report.csv' }, 500)</script>`,
      );
    case '/files/links':
      return page(
        'Links',
        '<a href="/files/report.csv">Report</a> <a href="/files/paper">Paper</a>',
      );
    case '/files/give':
      return page('Give', GIVE);
    case '/files/drawings':
      return page('Drawings', DRAWINGS);
    case '/files/map':
      return page('Map', '<canvas width="250" height="120"></canvas>');
    case '/files/shows':
      return page('Shows', SHOWS(query));
    default:
      return page('Text', `<p style="font: 16px monospace">${query}</p>`);
  }
}

/** A new key the way that AWS gives it. Made up, and in parts, or GitHub takes it for a real one. */
export const newPair = [
  `AKIA${'3EXAMPLE7QWERTYZ'}`,
  `wJ7rXUtnFEMI/${'K7MDENG+bPxRfiCYzz3KEY1234k'}`,
];
const CREDENTIALS = `Access key ID,Secret access key\n${newPair.join()}\n`;

const FILES = `
  <a href="/files/report.csv">Report</a>
  <a href="/files/paper">Paper</a>
  <a href="/files/paper" target="_blank">Paper in a new tab</a>
  <a href="/files/about">About</a>
  <a href="/files/gone">Gone</a>
  <a href="/files/big.bin">Big</a>
  <a href="/files/slow.csv">Slow link</a>
  <button id="opens">Open paper</button>
  <button id="late">Open paper late</button>
  <button id="later">Open paper much later</button>
  <button id="writes">Open a list</button>
  <button id="news">Open news</button>
  <button id="made">Made here</button>
  <button id="blob">Made in a new tab</button>
  <button id="both">Both</button>
  <button id="export">Export</button>
  <button id="formats">Formats</button> <span id="menu"></span>
  <button id="works">Slow report</button>
  <button>Nothing</button>
  <form action="/files/print" method="post" target="_blank"><button>Print</button></form>
  <iframe src="/files/links"></iframe>
  <p id="says"></p>
  <script>
    const paper = () => URL.createObjectURL(new Blob([${JSON.stringify(PAPER)}], { type: 'application/pdf' }));
    const save = (address, name) => {
      const link = document.createElement('a');
      link.href = address;
      link.download = name;
      link.click();
    };
    const on = (id, work) => { document.getElementById(id).onclick = work; };
    on('opens', () => window.open('/files/paper'));
    const openLate = (ms) => {
      const tab = window.open('about:blank');
      setTimeout(() => { tab.location = '/files/report.csv'; }, ms);
    };
    on('late', () => openLate(300));
    on('later', () => openLate(2500));
    on('writes', () => window.open('about:blank').document.write('<p>Three teas</p>'));
    on('news', () => window.open('/files/about'));
    on('made', () => save('data:text/plain,made here', 'made.txt'));
    on('blob', () => window.open(paper()));
    on('both', () => {
      save('data:text/plain,one', 'one.txt');
      setTimeout(save, 100, 'data:text/plain,two', 'two.txt');
    });
    on('export', () => { says.innerHTML = '<a href="/files/report.csv">As CSV</a>'; });
    on('formats', () => {
      if (menu.firstChild) menu.replaceChildren();
      else setTimeout(() => { menu.innerHTML = '<a href="/files/data.json">As data</a>'; }, 200);
    });
    on('works', async () => {
      says.textContent = 'Working on it';
      const answer = await fetch('/files/slow.csv');
      save(URL.createObjectURL(await answer.blob()), 'slow.csv');
    });
  </script>`;

const GIVE = `
  <p><label>Resume <input type="file" name="cv"></label></p>
  <p><label for="photos">Photos</label><input type="file" id="photos" multiple hidden></p>
  <p><button id="pick">Pick a letter</button><input type="file" id="letter" accept=".pdf, .docx" hidden></p>
  <p><button id="reads">Read a paper</button><input type="file" id="paper" hidden></p>
  <p><button id="opens">Open a scan</button> <label>Scan <input type="file" id="scan"></label></p>
  <p><button>Not for files</button> <a href="/files/about">Help</a></p>
  <p><label>Whole folder <input type="file" webkitdirectory></label></p>
  <ul id="got"></ul>
  <script>
    pick.onclick = () => letter.click();
    reads.onclick = () => paper.click();
    opens.onclick = () => setTimeout(() => scan.click(), 500);
    const slow = { paper: 700, scan: 200 };
    for (const field of document.querySelectorAll('input')) {
      field.onchange = async () => {
        if (slow[field.id]) await new Promise((done) => setTimeout(done, slow[field.id]));
        for (const file of field.files) {
          got.insertAdjacentHTML('beforeend', '<li></li>');
          got.lastChild.textContent = file.name + ' says ' + await file.text();
        }
      };
    }
  </script>`;

/**
 * Three that say something: a chart in two layers, a plan far below, and a map from another site under
 * that. The rest is for show.
 */
const DRAWINGS = `
  <style>
    body { margin: 0 } canvas { display: block }
    .top { position: relative; height: 300px } .top > * { position: absolute; inset: 0; margin: 0 }
  </style>
  <div class="top"><canvas width="900" height="300"></canvas><h1>We make all kinds of drawings</h1></div>
  <div class="top" style="height: 200px"><canvas id="chart" width="400" height="200"></canvas><canvas width="400" height="200"></canvas></div>
  <canvas width="90" height="30"></canvas>
  <canvas width="400" height="200" style="display: none"></canvas>
  <canvas width="400" height="200" style="pointer-events: none"></canvas>
  <svg width="300" height="200"><circle cx="100" cy="100" r="80"/></svg>
  <svg width="300" height="160" style="margin-top: 3000px"><text y="20">Door</text><text y="60">Table</text><text y="90">Lamp</text></svg>
  <iframe id="far" style="margin-top: 2000px; width: 500px; height: 300px"></iframe>
  <script>
    far.src = location.href.replace('127.0.0.1', 'localhost').replace('drawings', 'map');
    // One bar after the other, each time that the window is moved.
    onscroll = () => {
      const pen = chart.getContext('2d');
      pen.clearRect(0, 0, 400, 200);
      for (let bar = 0; bar < 8; bar++) setTimeout(() => pen.fillRect(bar * 50, 0, 40, 200), bar * 100);
    };
  </script>`;

/** The same words in many places, and each has its own way to be drawn. */
const SHOWS = (text: string) => `
  <style>
    body { font: 16px monospace; height: 3000px }
    input, textarea, select { font: inherit }
    p { margin: 4px 0 }
    #after::after { content: ${JSON.stringify(text)} }
  </style>
  <p>Before ${text} after</p>
  <p><b>${text.slice(0, 5)}</b><i>${text.slice(5)}</i></p>
  <p style="text-transform: uppercase">${text}</p>
  <p style="width: 90px; word-break: break-all">${text}</p>
  <p id="after"></p>
  <p><input value="${text}"> <input placeholder="${text}"> <textarea>${text}</textarea></p>
  <p><select><option>${text}</option></select></p>
  <div id="host"></div>
  <div style="height: 40px; overflow: auto" id="box"><div style="height: 90px"></div>${text}</div>
  <div style="position: fixed; right: 8px; bottom: 8px">${text}</div>
  <div style="position: absolute; left: 600px; top: 300px; transform: rotate(20deg)">${text}</div>
  <svg width="300" height="30"><text x="5" y="20">${text}</text></svg>
  <iframe src="/files/text?q=${encodeURIComponent(text)}" style="height: 60px"></iframe>
  <iframe id="far" style="height: 60px"></iframe>
  <h2>The end</h2>
  <script>
    host.attachShadow({ mode: 'closed' }).innerHTML = '<p>' + ${JSON.stringify(text)} + '</p>';
    box.scrollTop = 90;
    // Another site, as far as Chromium knows.
    far.src = location.href.replace('127.0.0.1', 'localhost').replace('/files/shows', '/files/text');
    scrollTo(0, 30);
  </script>`;
