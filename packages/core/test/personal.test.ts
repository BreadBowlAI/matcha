import { describe, expect, it } from 'vitest';
import { emailsIn, imagesIn, phonesIn, type Span, withoutImages } from '../src/personal.ts';

const cut = (text: string, all: Span[]) => all.map(({ from, to }) => text.slice(from, to));
const emails = (text: string) => cut(text, emailsIn(text));
const phones = (text: string) =>
  cut(
    text,
    phonesIn(text, () => false),
  );
const images = (text: string) =>
  cut(
    text,
    imagesIn(text, ({ host }) => host === 'media.example.net'),
  );

describe('email addresses', () => {
  it.each([
    ['Write to jane.doe+tea@mail.example.co.uk.', 'jane.doe+tea@mail.example.co.uk'],
    ['(jane@example.com)', 'jane@example.com'],
    ['<jane@example.com>;', 'jane@example.com'],
    ['mailto:jane@example.com?subject=Hi', 'jane@example.com'],
    ['https://a.com/?mail=jane%40example.com&x=1', 'jane%40example.com'],
    ['https://b.com/?to=https%3A%2F%2Fa.com%3Fmail%3Djane%2540example.com', 'jane%2540example.com'],
    ['{"email":"jane\\u0040example.com"}', 'jane\\u0040example.com'],
    ['{"text":"Hi\\njane@example.com"}', 'jane@example.com'],
    ['{"text":"\\u003cjane@example.com\\u003e"}', 'jane@example.com'],
    ['jane&#64;example.com', 'jane&#64;example.com'],
    ['jane [at] example [dot] com', 'jane [at] example [dot] com'],
    ['j***e@example.com', 'j***e@example.com'],
    ['jürgen@bücher.example', 'jürgen@bücher.example'],
    ['by @sam and jane@example.com', 'jane@example.com'],
  ])('finds the one in %s', (text, email) => {
    expect(emails(text)).toEqual([email]);
  });

  it('leaves alone what only looks a bit like it', () => {
    for (const text of [
      'npm install react@19.2.0 @scope/pkg@1.0.0 next@latest',
      'logo@2x.png and icon@3x.webp',
      'git@github.com:me/shop.git',
      'https://medium.com/@jane.doe/tea',
      'Meet me @ example.com',
      'import x from "a@b.js"',
    ]) {
      expect(emails(text)).toEqual([]);
    }
  });

  it('finds each one in a list', () => {
    expect(emails('a@x.com,b@x.com; c@x.com/d@x.com')).toHaveLength(4);
  });
});

describe('phone numbers', () => {
  it.each([
    ['+1 (555) 123-4567'],
    ['(555) 123-4567'],
    ['555-123-4567'],
    ['555.123.4567'],
    ['1-800-555-0199'],
    ['+44 20 7946 0958'],
    ['+442079460958'],
    ['+351 912 345 678'],
    ['+49 (0) 30 1234567'],
    ['0049 30 1234567'],
    ['020 7946 0958'],
    ['06 12 34 56 78'],
    ['0171/1234567'],
    ['(030) 1234567'],
    ['(02) 9374 4000'],
    ['+91 98765 43210'],
    ['+86 138-0013-8000'],
  ])('knows %s by how it is written', (phone) => {
    expect(phones(phone)).toEqual([phone]);
    expect(phones(`See ${phone}, or come by.`)).toEqual([phone]);
  });

  it.each([
    ['Phone: 5551234567', '5551234567'],
    ['Phone (work): 555 1234', '555 1234'],
    ['Call us at 612 345 678', '612 345 678'],
    ['term: Mobile\ndefinition: 5551234567', '5551234567'],
    ['tel:5551234567', '5551234567'],
    ['https://wa.me/15551234567', '15551234567'],
    ['{"phoneNumber":5551234567}', '5551234567'],
    ['{"home_phone":"5551234567"}', '5551234567'],
    ['{"text":"Phone:\\n5551234567"}', '5551234567'],
    ['?phone=%2B15551234567', '%2B15551234567'],
    ['电话:13800138000', '13800138000'],
  ])('knows the one in %s by the words before it', (text, phone) => {
    expect(phones(text)).toEqual([phone]);
  });

  it('leaves other numbers alone', () => {
    for (const text of [
      '2026-12-26',
      '26.12.2026 10:30',
      '12/26/2026',
      'since 2019-2023',
      '1999 - 2004',
      'Call before 2026-12-26',
      '192.168.100.200',
      'Total: 1 234 567',
      '$1234567890',
      '1234567890 USD',
      '5551234567 views',
      'Order 5551234567',
      'Order 123-4567890-1234567',
      '4111 1111 1111 1111',
      'ISBN 978-3-16-148410-0',
      '3.14159265358979',
      'x=0.1234567890',
      '/status/1871234567890123456',
      'v10.15.7',
      '{"id":5551234567,"at":1766707200}',
      'iPhone 1234567',
      'https://example.com/p/5551234567',
      '10:30-11:45',
      '100 200 300 400',
      'hotel: 1234567',
    ]) {
      expect(phones(text), text).toEqual([]);
    }
  });
});

describe('HTML', () => {
  const hidden = '[hidden: image]';
  it.each([
    ['<img src="/a?1" alt="A boat">', `<img src="${hidden}" alt="A boat">`],
    ['<img alt="a > b" srcset="/a 1x, /b 2x"/>', `<img alt="a > b" srcset="${hidden}"/>`],
    [
      '<a href="/in/jane"><img data-id="7" src="/a"></a>',
      `<a href="/in/jane"><img data-id="7" src="${hidden}"></a>`,
    ],
    [
      '<p style="background: url(&quot;/a b&quot;) red">',
      `<p style="background: url(${hidden}) red">`,
    ],
    [
      '<i style="background: url(data:image/svg+xml,x)">',
      '<i style="background: url(data:image/svg+xml,x)">',
    ],
    [
      '<svg><use href="#a"/><g fill="url(#b)"/></svg>',
      '<svg><use href="#a"/><g fill="url(#b)"/></svg>',
    ],
    ['<script src="/a.js"></script>', '<script src="/a.js"></script>'],
  ])('%s loses where its pictures are, and nothing else', (html, safe) => {
    expect(withoutImages(html)).toBe(safe);
  });

  it.each(['<img ', '<img a', '<img a="', 'url(', 'url(&quot;', ' a="b"'])(
    'is not kept busy by many times "%s"',
    (part) => {
      const started = performance.now();
      withoutImages(`<img${part.repeat(200_000)}`);
      expect(performance.now() - started).toBeLessThan(5_000);
    },
  );
});

describe('addresses of images', () => {
  it.each([
    ['link "Jane" -> /people/jane.jpg', '/people/jane.jpg'],
    ['"https:\\/\\/a.com\\/jane.png?size=2"', 'https:\\/\\/a.com\\/jane.png?size=2'],
    [
      '"https://media.example.net/dms/C5603AQ?e=1\\u0026v=2"',
      'https://media.example.net/dms/C5603AQ?e=1\\u0026v=2',
    ],
    ['/_next/image?url=%2Fjane.jpg&w=640', '/_next/image?url=%2Fjane.jpg&w=640'],
    ['data:image/png;base64,iVBORw0KGgo=', 'data:image/png;base64,iVBORw0KGgo='],
    ['//cdn.a.com/jane.webp', '//cdn.a.com/jane.webp'],
  ])('finds the one in %s', (text, address) => {
    expect(images(text)).toEqual([address]);
  });

  it('leaves other addresses alone, and names of files', () => {
    for (const text of [
      'logo.png',
      'https://a.com/people/jane',
      'https://media.example.net/app.js',
      'https://other.example.net/dms/C5603AQ',
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E",
      'and/or',
    ]) {
      expect(images(text), text).toEqual([]);
    }
  });
});

it('is quick, also with texts that were made to be slow', () => {
  const long = 300_000;
  const texts = [
    'a',
    '1',
    '@',
    'a@',
    '1 ',
    '(1',
    '%40',
    'a.',
    '/a',
    ' (at) ',
    '+1-',
    'call ',
    '\\u0040',
    '%25',
  ].map((part) => part.repeat(long / part.length));
  for (const text of texts) {
    const start = performance.now();
    emails(text);
    phones(text);
    images(text);
    expect(performance.now() - start, text.slice(0, 10)).toBeLessThan(3_000);
  }
});
