import { Transform } from 'node:stream';
import { type Secret, writtenAs } from '@matcha/core';

/** Turns keys back into their names, also when one arrives in two halves. */
export function nameSecrets(secrets: Secret[]) {
  const all = secrets
    .flatMap(({ name, value }) =>
      value ? writtenAs(value).map((one) => ({ name: `[secret: ${name}]`, value: one })) : [],
    )
    .sort((a, b) => b.value.length - a.value.length);
  const inText = (text: string) =>
    all.reduce((done, { name, value }) => done.replaceAll(value, name), text);

  /** How many letters at the end could be the start of a key. */
  const unsure = (text: string) =>
    Math.max(
      0,
      ...all.map(({ value }) => {
        for (let size = Math.min(value.length - 1, text.length); size > 0; size--) {
          if (text.endsWith(value.slice(0, size))) return size;
        }
        return 0;
      }),
    );

  const inStream = () => {
    // One letter per byte, so nothing that isn't text gets damaged.
    let kept = '';
    return new Transform({
      transform(chunk: Buffer, _encoding, done) {
        const text = inText(kept + chunk.toString('latin1'));
        const size = unsure(text);
        kept = text.slice(text.length - size);
        done(null, Buffer.from(text.slice(0, text.length - size), 'latin1'));
      },
      flush(done) {
        done(null, Buffer.from(kept, 'latin1'));
      },
    });
  };
  return { inText, inStream };
}
