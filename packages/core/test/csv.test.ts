import { describe, expect, it } from 'vitest';
import { type ItemDraft, readExport, writeExport } from '../src/index.ts';

const where = { only_me: true, environments: [] };
const read = (text: string, known: Parameters<typeof readExport>[1] = []) =>
  readExport(text, known, where);

describe('importing logins', () => {
  // The first line of each is how that program names its columns.
  it.each<[string, string, string]>([
    ['Chrome', 'name,url,username,password,note', 'GitHub,https://github.com/login,sam,PW,'],
    [
      'Firefox',
      '"url","username","password","httpRealm","formActionOrigin","guid"',
      '"https://github.com","sam","PW",,"https://github.com","{1}"',
    ],
    ['Safari', 'Title,URL,Username,Password,Notes,OTPAuth', 'GitHub,https://github.com/,sam,PW,,'],
    [
      '1Password',
      'Title,Website,Username,Password,One-time password,Favorite status,Archived status,Tags,Notes',
      'GitHub,https://github.com,sam,PW,,false,false,,',
    ],
    [
      'Bitwarden',
      'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp',
      ',,login,GitHub,,,0,"https://github.com,https://gist.github.com",sam,PW,',
    ],
    [
      'LastPass',
      'url,username,password,totp,extra,name,grouping,fav',
      'https://github.com/login,sam,PW,,,GitHub,,0',
    ],
    [
      'Proton Pass',
      'type,name,url,email,username,password,note,totp',
      'login,GitHub,https://github.com,sam,,PW,,',
    ],
  ])('reads what %s exports', (_, titles, row) => {
    const { drafts, left_out } = read(`${titles}\r\n${row.replace('PW', 'my long password')}\r\n`);
    expect(left_out).toEqual([]);
    expect(drafts).toEqual([
      {
        ...{ name: expect.stringMatching(/^github/), kind: 'login', sites: ['github.com'] },
        ...{ username: 'sam', value: 'my long password', only_me: true, environments: [] },
        ...{ code: undefined, note: undefined },
      },
    ]);
  });

  it('keeps odd text, codes and notes as they are', () => {
    const { drafts } = read(
      `\uFEFFname,url,username,password,note,totp
"Café, the ""good"" one",http://www.shop.co.uk:80/x,,"  a,""b""
c ","two
lines",jbsw y3dp ehpk 3pxp`,
    );
    expect(drafts).toMatchObject([
      {
        ...{ name: 'cafe-the-good-one', sites: ['shop.co.uk'], username: undefined },
        ...{ value: '  a,"b"\nc ', note: 'two\nlines', code: { secret: 'JBSWY3DPEHPK3PXP' } },
      },
    ]);
  });

  it('makes tags of what others call folders', () => {
    const { drafts } = read(
      `folder,type,name,login_uri,login_username,login_password
Client A,login,one,https://one.test,sam,my long password
Work/Größe,login,two,https://two.test,sam,my long password
"茶; shop,",login,three,https://three.test,sam,my long password
 / ,login,four,https://four.test,sam,my long password`,
    );
    expect(drafts.map(({ tags }) => tags)).toEqual([
      ...[['client-a'], ['work-größe'], ['茶', 'shop'], undefined],
    ]);
  });

  it('says what stays behind, and never makes two of one', () => {
    const { drafts, left_out } = read(
      `name,url,username,password,totp
mail,https://mail.example.com,sam,my long password,
mail,https://example.com,jo,my long password,
again,https://www.example.com,SAM,my long password,
pin,https://bank.test,sam,1234,
note,https://bank.test,sam,,
app,android://abc@com.example/,sam,my long password,
wifi,,,my long password,
old,https://old.test,sam,my long password,steam://ABC
known,https://known.test,sam,my long password,
`,
      [{ name: 'mail', kind: 'login', sites: ['login.known.test'], username: 'sam' }],
    );
    expect(drafts.map(({ name, username }) => `${name} ${username}`)).toEqual([
      ...['mail-2 sam', 'mail-3 jo', 'old sam'],
    ]);
    expect(left_out.map(({ name, why }) => `${name}: ${why}`)).toEqual([
      'again: You have a login for this account already.',
      "pin: Its password is shorter than 6 letters, so it can't be hidden.",
      'note: It has no password.',
      'app: It has no website.',
      'wifi: It has no website.',
      expect.stringMatching(/^old: It came along, but not its one-time code\./),
      'known: You have a login for this account already.',
    ]);
  });

  it('says so when the file is something else', () => {
    for (const text of ['', 'hello', '{"items":[]}', 'name,url\na,b']) {
      expect(() => read(text), text).toThrow(/Export your logins as CSV/);
    }
    expect(() => read('name,url,username,password\na,b,c,"not closed')).toThrow(/broken at row 2/);
  });
});

describe('exporting logins', () => {
  const seed = { secret: 'JBSWY3DPEHPK3PXP', digits: 8, period: 60, algorithm: 'SHA-256' } as const;
  const passkey = { id: '1', site: 'shop.test', key: 'k', user: 'u', count: 1 };
  const login = { kind: 'login' as const, sites: ['github.com'], username: 'sam' };
  const simple = { ...login, name: 'github', value: 'my password' };

  it('writes what Apple, Chrome, Firefox and Bitwarden read', () => {
    expect(writeExport([simple, { ...simple, name: 'key', username: undefined }])).toEqual({
      text: 'Title,URL,Username,Password,Notes,OTPAuth\r\ngithub,https://github.com/,sam,my password,,\r\nkey,https://github.com/,,my password,,\r\n',
      count: 2,
      left_out: [],
    });
  });

  it('reads all of it back, however odd it is', () => {
    const seedOf = ({ code }: ItemDraft) => (code === 'none' ? undefined : code);
    const drafts: ItemDraft[] = [
      { ...simple, value: '  a,"b"\r\nc ', note: '"two"\nlines, with a comma', code: seed },
      {
        ...simple,
        name: 'shop',
        sites: ['localhost:8080'],
        username: 'a b:c@d.test',
        value: '=1+"1"',
      },
      { ...simple, name: 'tea', sites: ['tea.test'], username: undefined, value: "密码 💚 'x'" },
    ].map((one) => ({ ...where, note: undefined, code: undefined, ...one }));
    expect(read(writeExport(drafts.map((one) => ({ ...one, code: seedOf(one) }))).text)).toEqual({
      drafts,
      left_out: [],
    });
  });

  it('has a line for each website, and says what does not fit in', () => {
    const { text, count, left_out } = writeExport([
      { ...simple, sites: ['github.com', 'localhost:8080'] },
      { ...simple, name: 'both', passkeys: [passkey] },
      { ...login, name: 'only-passkey', passkeys: [passkey] },
      { ...login, name: 'only-code', sites: ['code.test'], code: seed },
    ]);
    expect(
      text
        .split('\r\n')
        .slice(1, -1)
        .map((line) => line.split(',')[1]),
    ).toEqual([
      ...[
        'https://github.com/',
        'http://localhost:8080/',
        'https://github.com/',
        'https://code.test/',
      ],
    ]);
    expect(count).toBe(3);
    expect(left_out.map(({ name }) => name)).toEqual(['both', 'only-passkey']);
  });

  const aws = { ...simple, name: 'aws', sites: ['aws.amazon.com'], tags: ['acme', 'shop'] };
  const key = {
    name: 'acme-key',
    kind: 'api_key',
    sites: ['amazonaws.com'],
    tags: ['acme'],
  } as const;
  const keys = [
    { ...aws },
    { ...key, sites: [...key.sites], tags: [...key.tags], value: 'the key of acme' },
    { ...key, name: 'shop-key', sites: [...key.sites], tags: ['shop'], value: 'the key of shop' },
    simple,
  ];

  it('brings many keys of one account back, with their tags', () => {
    const { text, count } = writeExport(keys);
    expect(text.split('\r\n').slice(0, 3)).toEqual([
      'Title,URL,Username,Password,Notes,OTPAuth,Tags,Type',
      'aws,https://aws.amazon.com/,sam,my password,,,acme;shop,login',
      'acme-key,https://amazonaws.com/,,the key of acme,,,acme,key',
    ]);
    expect(count).toBe(4);
    const { drafts, left_out } = read(text);
    expect(left_out).toEqual([]);
    expect(drafts).toMatchObject([
      { ...aws, sites: ['amazon.com'] },
      ...keys.slice(1).map(({ name, kind, value }) => ({ name, kind, value })),
    ]);
    expect(drafts.map(({ tags }) => tags)).toEqual([
      ...[['acme', 'shop'], ['acme'], ['shop'], undefined],
    ]);
    // The same file once more brings nothing.
    const known = drafts.map(({ name, kind, sites, username }) => ({
      name,
      kind,
      sites,
      username,
    }));
    expect(read(text, known).drafts).toEqual([]);
    expect(read(text, known).left_out[1]?.why).toBe('You have this key already.');
  });

  it('writes one project, and does not name the others', () => {
    const { text, count } = writeExport(keys, ['acme']);
    expect(count).toBe(2);
    expect(text).toContain('aws,https://aws.amazon.com/,sam,my password,,,acme,login');
    expect(text).not.toMatch(/shop|github/);
    expect(writeExport(keys, ['acme', 'shop']).count).toBe(3);
    expect(writeExport(keys, []).count).toBe(0);
  });
});
