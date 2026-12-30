import { describe, expect, it } from 'vitest';
import { type FileKey, lostIn, partsOf, withKeys } from '../src/env-file.ts';

const key = (variable: string, value: string): FileKey => ({ variable, value, secret: 'a-key' });
const put = (text: string, ...keys: FileKey[]) => withKeys(partsOf(text, '.env'), keys, '.env');
const lost = (text: string, ...keys: FileKey[]) => lostIn(partsOf(text, '.env'), keys);

describe('a .env file', () => {
  it('gets new keys at the end, and keeps the rest as it is', () => {
    const text = '# My shop\nPORT=3000\n\n  NAME = "Tea # shop"  # shown on top\nLAST=1';
    expect(put(text, key('AWS_KEY', 'AKIA1'), key('AWS_SECRET', 'a/b+c='))).toBe(
      `${text}\nAWS_KEY=AKIA1\nAWS_SECRET=a/b+c=\n`,
    );
    expect(put('', key('A', '1'))).toBe('A=1\n');
  });

  it('gets a key in the place where that name is already, once', () => {
    const text = 'A=\n# the key\nKEY=[secret: stripe]\nB=2\nKEY="[secret: old]"\nC=3\n';
    expect(put(text, key('KEY', 'sk_1'))).toBe('A=\n# the key\nKEY=sk_1\nB=2\nC=3\n');
    // The end of a name is not that name, and a comment is no value.
    expect(put('MY_KEY=1\n#KEY=2\n', key('KEY', '3'))).toBe('MY_KEY=1\n#KEY=2\nKEY=3\n');
  });

  it('keeps the way that its lines are written', () => {
    expect(put('A=1\r\nB=\r\n', key('B', '2'), key('C', '3'))).toBe('A=1\r\nB=2\r\nC=3\r\n');
    expect(put('# me\nexport A=1\n', key('A', '2'), key('B', '3'))).toBe(
      '# me\nexport A=2\nexport B=3\n',
    );
    expect(put('export A=1\nB=2\n', key('C', '3'))).toBe('export A=1\nB=2\nC=3\n');
  });

  it('may have a value of many lines', () => {
    const pem = '-----BEGIN KEY-----\nabc=\nKEY=no\n-----END KEY-----\n';
    const text = put('A=1\n', key('PEM', pem));
    expect(text).toBe(`A=1\nPEM='${pem}'\n`);
    expect(put(text, key('KEY', '1'))).toBe(`${text}KEY=1\n`);
    expect(lost(text, key('PEM', pem))).toEqual([]);
    expect(put(text, key('PEM', 'x'))).toBe('A=1\nPEM=x\n');
  });

  it('keeps what someone wrote after a value', () => {
    expect(
      put(
        'KEY= # ask Bob\nB="x"\t# it\'s "b"\nC=#c\r\n',
        key('KEY', '1'),
        key('B', '2'),
        key('C', '3'),
      ),
    ).toBe('KEY=1 # ask Bob\r\nB=2\t# it\'s "b"\r\nC=3 #c\r\n');
    // So the same once more changes nothing.
    const text = 'KEY=sk_1 # until May\nPEM="a b" # two\n';
    expect(put(text, key('KEY', 'sk_1'))).toBe(text);
    expect(lost(text, key('KEY', 'sk_1'), key('PEM', 'a b'))).toEqual([]);
  });

  it('may have quotes that programs do not agree on, and loses nothing', () => {
    const text = 'DIR="C:\\data\\"\nPORT=3000\nTOKEN="old"\n';
    expect(put(text, key('DIR', 'x'))).toBe('DIR=x\nPORT=3000\nTOKEN="old"\n');
    // This one is never closed, so it ends with its line.
    expect(put('A="old\nB="x"\n', key('A', '1'))).toBe('A=1\nB="x"\n');
    for (const line of ['KEY=""old"', "KEY=''old", 'KEY="[secret: a]"old', 'KEY="a" b']) {
      expect(lost(line, key('KEY', 'new')), line).toEqual(['KEY']);
    }
  });

  it('gives a key to no other name', () => {
    // For Node, the value of A would be the whole next line.
    expect(put('A= \nB=\t\r\n', key('KEY', 'sk_1'))).toBe('A=\nB=\r\nKEY=sk_1\r\n');
    // And here it would end at the next quote, wherever that is.
    expect(put("MSG='tis\nB=2\n", key('KEY', 'a b'))).toBe('MSG=\'tis\nB=2\nKEY="a b"\n');
    // And "dotenv" would read on after the first line here.
    expect(() => put('A="\\"\nB=\n# "\n', key('KEY', 'sk_1'), key('B', '2'))).toThrow(
      'another way',
    );
    const both = () => put('MSG=\'tis\nB=2\nC="\n', key('KEY', 'a b'));
    expect(both).toThrow('programs would read other lines of .env in another way');
  });

  it('gets quotes only where they are needed', () => {
    expect(put('', key('A', 'postgres://me:pw@db.test:5432/shop'))).toBe(
      'A=postgres://me:pw@db.test:5432/shop\n',
    );
    expect(put('', key('A', 'a b#c$d'))).toBe("A='a b#c$d'\n");
    expect(put('', key('A', "it's"))).toBe('A="it\'s"\n');
    expect(() => put('', key('A', `'$HOME"`))).toThrow('a-key has signs in it');
  });

  it('says which values nobody could get back', () => {
    const text = 'A=old\nB=\nC=[secret: c]\nD="same"\nE= # nothing yet\nF=old # mine\n';
    const all = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((name) => key(name, 'same'));
    expect(lost(text, ...all)).toEqual(['A', 'F']);
  });

  it('may have names that start with a number', () => {
    expect(put('2FA_SECRET=abc\n', key('KEY', '1'))).toBe('2FA_SECRET=abc\nKEY=1\n');
  });

  it('is called by its name when only some programs can read it', () => {
    const text = 'DIR="C:\\d\\"\nB="\none two"\n';
    expect(() => put(text, key('KEY', '1'))).toThrow(/^\.env is not a \.env file: line 3 /);
  });

  it.each([
    ['{ "key": "sk_live_1" }', 1],
    ['A=1\n[default]\nB=2', 2],
    ["A=1\n\nconst key = 'sk_live_1';", 3],
  ])('is not just any file: %j', (text, line) => {
    let said = '';
    try {
      partsOf(text, 'x.txt');
    } catch (error) {
      said = (error as Error).message;
    }
    expect(said).toContain(`x.txt is not a .env file: line ${line} is no NAME=value.`);
    expect(said).not.toContain('sk_live');
  });
});
