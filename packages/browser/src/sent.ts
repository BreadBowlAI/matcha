import type { CDPSession, Page, Request } from 'playwright-core';

const late = new WeakMap<Request, string>();

/** What a page has sent, when that is text. */
export const sentIn = (request: Request): string | undefined =>
  request.postData() ?? late.get(request);

const typeOf = (headers: Record<string, string>) =>
  Object.entries(headers).find(([name]) => name.toLowerCase() === 'content-type')?.[1] ?? '';

/** Files can be very big, and nobody can write them in a manifest anyway. */
const isText = (headers: Record<string, string>) =>
  /\bjson\b|\bx-www-form-urlencoded\b|^text\//i.test(typeOf(headers));

/** The others only ask, and a page can do that all day long. */
const canSend = (method: string) => !/^(?:GET|HEAD)$/i.test(method);

/** What Chromium keeps for this. It is mostly for what comes back, and that is of no use here. */
const KEPT = { maxTotalBufferSize: 4_000_000, maxResourceBufferSize: 1_000_000 };

/**
 * Many apps send a copy of a request, or put their data in a Blob first. Playwright does not know what is in
 * those. Chromium does, but one has to ask it for each. This starts when something is done on a page, so a page
 * that is only read loses no time.
 */
export class LateTexts {
  readonly #page: Page;
  readonly #line: Promise<CDPSession | undefined>;
  #isOn: Promise<unknown> | undefined;
  /** Both hear of the same requests in the same order. So the first of one belongs to the first of the other. */
  readonly #requests = new Map<string, Request[]>();
  readonly #texts = new Map<string, Promise<string | undefined>[]>();

  constructor(page: Page, line: Promise<CDPSession | undefined>) {
    this.#page = page;
    this.#line = line;
  }

  listen(): Promise<unknown> {
    this.#isOn ??= this.#start().catch(() => {});
    return this.#isOn;
  }

  async #start(): Promise<void> {
    const line = await this.#line;
    if (!line) return;
    await line.send('Network.enable', KEPT);
    line.on('Network.requestWillBeSent', ({ requestId, request }) => {
      const { method, url, headers, hasPostData } = request;
      if (!canSend(method) || request.postData !== undefined || !isText(headers)) return;
      // Nothing is something to know too, or the text of the next one would go with this one.
      const text = hasPostData
        ? line.send('Network.getRequestPostData', { requestId }).then((one) => one.postData)
        : Promise.resolve(undefined);
      text.catch(() => {});
      put(this.#texts, keyOf(method, url, headers), text);
      this.#match(keyOf(method, url, headers));
    });
    this.#page.on('request', (request) => {
      const headers = request.headers();
      if (!canSend(request.method()) || request.postData() !== null || !isText(headers)) return;
      const key = keyOf(request.method(), request.url(), headers);
      put(this.#requests, key, request);
      this.#match(key);
    });
  }

  #match(key: string): void {
    const [requests, texts] = [this.#requests.get(key) ?? [], this.#texts.get(key) ?? []];
    while (requests.length > 0 && texts.length > 0) {
      const [request, text] = [requests.shift(), texts.shift()];
      text
        ?.then((said) => void (request && said !== undefined && late.set(request, said)))
        .catch(() => {});
    }
  }
}

const keyOf = (method: string, url: string, headers: Record<string, string>) =>
  [method, url.replace(/#.*/s, ''), typeOf(headers)].join(' ');

function put<T>(all: Map<string, T[]>, key: string, one: T): void {
  const list = all.get(key) ?? [];
  list.push(one);
  all.set(key, list);
}
