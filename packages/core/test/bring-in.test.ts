import { describe, expect, it } from 'vitest';
import { readExport } from '../src/index.ts';

const where = { only_me: true, environments: [] };
const read = (text: string, known: Parameters<typeof readExport>[1] = []) =>
  readExport(text, known, where);

describe('bringing in logins', () => {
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
      [{ name: 'mail', sites: ['login.known.test'], username: 'sam' }],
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
