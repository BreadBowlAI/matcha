import { mkdirSync, writeFileSync } from 'node:fs';
import { files } from './logo.ts';
import { page } from './page.ts';

// Writes the homepage to `dist`, and the logo to `assets`. Run it with `pnpm site`.

const dist = new URL('../dist/', import.meta.url);
const assets = new URL('../../../assets/', import.meta.url);

mkdirSync(dist, { recursive: true });
writeFileSync(new URL('index.html', dist), page());
for (const [name, file] of Object.entries(files)) writeFileSync(new URL(name, assets), file);
console.log(`The homepage is ${new URL('index.html', dist).pathname}`);
