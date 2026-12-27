import { randomInt } from 'node:crypto';

/** A club that people can join, and where the ways in are not like anywhere else. */
export interface Club {
  /** Each email address, with its password if there is one. */
  members: Map<string, string>;
  /** The codes that it sent, the newest one last. */
  mailed: string[];
  /** Signing in takes a code from an email too. */
  isCareful: boolean;
}
export const newClub = (): Club => ({ members: new Map(), mailed: [], isCareful: false });

interface Asked {
  url: URL;
  method: string;
  cookie: string;
  sent: () => Promise<string>;
  page: (title: string, body: string, headers?: object) => void;
  redirect: (to: string, headers?: object) => void;
}

const form = (action: string, inside: string, button: string) =>
  `<form method="post" action="${action}">${inside}<button>${button}</button></form>`;
const hidden = (email: string) => `<input type="hidden" name="email" value="${email}">`;
const alert = (text: string) => `<p role="alert">${text}</p>`;
const field = (name: string, label: string, more = '') =>
  `<input name="${name}" aria-label="${label}" ${more}>`;
const secret = 'type="password"';

/** Pages under /club. Another site can vouch for someone, and its pages are under /ids. */
export async function answerClub({ url, method, cookie, ...with_ }: Asked, club: Club) {
  const { sent, page, redirect } = with_;
  const given = new URLSearchParams(method === 'POST' ? await sent() : '');
  const of = (name: string) => given.get(name) ?? '';
  const email = of('email');
  const ids = url.searchParams.get('ids') ?? '';
  const mail = () => club.mailed.push(String(randomInt(100_000, 999_999)));
  const welcome = (who: string) =>
    redirect('/club/home', { 'set-cookie': `club=${encodeURIComponent(who)}; Path=/; HttpOnly` });

  const askCode = (action: string, label: string, button: string, why = '') =>
    page(
      'Check your email',
      `${why}${form(action, hidden(email) + field('code', label), button)}<button>Send another</button>`,
    );

  switch (url.pathname) {
    case '/club/join': {
      const start = (why = '') => {
        const back = (to: string) => `${ids}/ids/allow?back=${encodeURIComponent(url.origin + to)}`;
        const vouched = ids
          ? `<a href="${back('/club/vouched')}">Continue with Ids</a>
             <button onclick="open('${back('/club/vouched?window')}', 'ids', 'width=300,height=300')">Ids in a window</button>`
          : '';
        const fields = field('name', 'Full name') + field('email', 'Email');
        return page('Join', why + form('/club/join', fields, 'Continue') + vouched);
      };
      if (method !== 'POST') return start();
      if (club.members.has(email)) return start(alert('There is an account for this email.'));
      return page(
        'Almost there',
        form(
          '/club/password',
          `${hidden(email)}${field('password', 'Create a password', secret)}${field('again', 'Repeat it', secret)}`,
          'Create account',
        ),
      );
    }
    case '/club/password':
      if (of('password').length < 8 || of('password') !== of('again'))
        return redirect('/club/join');
      club.members.set(`${email} waits`, of('password'));
      mail();
      return askCode('/club/code', 'Verification code', 'Verify');
    case '/club/code':
      if (of('code') !== club.mailed.at(-1)) {
        return askCode('/club/code', 'Verification code', 'Verify', alert('That is not the code.'));
      }
      club.members.set(email, club.members.get(`${email} waits`) ?? '');
      return welcome(email);
    case '/club/vouched': {
      const who = url.searchParams.get('who') ?? '';
      if (url.searchParams.has('window')) {
        return page(
          'Done',
          `<script>opener.location = '/club/vouched?who=${who}'; close()</script>`,
        );
      }
      club.members.set(who, '');
      return welcome(who);
    }
    case '/club/enter': {
      const fields =
        field('house', 'House') + field('email', 'Member') + field('word', 'Secret word', secret);
      const start = (why = '') => page('Club', why + form('/club/enter', fields, 'Enter'));
      if (method !== 'POST') return start();
      const isRight = of('house') === 'Green' && club.members.get(email) === of('word');
      if (!isRight || !email) return start(alert('The secret word is wrong.'));
      if (!club.isCareful) return welcome(email);
      mail();
      return askCode('/club/door', 'Door code', 'Open the door');
    }
    case '/club/door':
      return of('code') === club.mailed.at(-1) ? welcome(email) : redirect('/club/enter');
    case '/club/home': {
      const who = /\bclub=([^;]+)/.exec(cookie)?.[1];
      if (!who) return redirect('/club/enter');
      return page('Club', `<p>Hello ${decodeURIComponent(who)}</p><p>Tea of the day: Sencha</p>`);
    }
    case '/ids/allow': {
      const back = new URL(url.searchParams.get('back') ?? '');
      back.searchParams.set('who', 'ada@example.com');
      if (method !== 'POST' && !/\bids=yes\b/.test(cookie)) {
        const ask = '<p>The club wants to know your name and your email.</p>';
        return page('Ids', ask + form(url.pathname + url.search, '', 'Allow'));
      }
      return redirect(back.href, { 'set-cookie': 'ids=yes; Path=/; HttpOnly' });
    }
  }
  return page('Nothing here', '');
}
