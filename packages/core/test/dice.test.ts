import { describe, expect, it } from 'vitest';
import { isRolled } from '../src/dice.ts';

/** The same ones each time. */
function rolled(signs: string, seed: number, [parts, length]: [number, number]): string {
  let at = seed;
  const next = () => {
    at = (at * 48_271) % 2_147_483_647;
    return signs[at % signs.length] ?? '';
  };
  return Array.from({ length: parts }, () => Array.from({ length }, next).join('')).join('-');
}

const [small, digits] = ['abcdefghijklmnopqrstuvwxyz', '0123456789'];
const capital = small.toUpperCase();

describe('what was rolled with dice', () => {
  it.each([
    { signs: small + capital + digits, size: [1, 20], least: 98 },
    { signs: small + capital + digits, size: [1, 32], least: 99 },
    { signs: small + digits, size: [1, 20], least: 98 },
    { signs: capital + digits, size: [1, 16], least: 99 },
    { signs: small + capital, size: [1, 24], least: 97 },
    { signs: '0123456789abcdef', size: [1, 16], least: 96 },
    { signs: '0123456789abcdef', size: [1, 32], least: 99 },
    // Like the keys that come with something in a box.
    { signs: capital + digits, size: [4, 4], least: 96 },
    { signs: capital + digits, size: [5, 5], least: 99 },
  ] as const)('is found: $size of $signs', ({ signs, size, least }) => {
    const all = Array.from({ length: 2000 }, (_, at) => rolled(signs, at + 1, [size[0], size[1]]));
    expect(all.filter(isRolled).length / 20).toBeGreaterThanOrEqual(least);
  });

  it.each([
    '521xueweihan/HelloGitHub',
    'mistralai/NemoChonk-Flash-422B-A24B-Preview',
    'spaces/facebook/ActionMeshV2',
    'laion/CLIP-ViT-L-14-laion2B-s32B-b82K',
    'lmms-lab-encoder/LLaVA-OneVision-2.5-9B-Instruct',
    'HuggingFaceH4/ultrachat_200k',
    'fighting41love/funNLP',
    'COMPRESSED_RGB_S3TC_DXT1_EXT',
    'createStandaloneSseWithGetStreamableHttp',
    'WhatsApp-Image-2026-12-27-at-07.33.10.jpeg',
    'x86_64-unknown-linux-gnu',
    '1796732142000123456',
    'Rindfleischetikettierungsgesetz',
    'llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogoch',
    'konstantynopolitanczykowianeczka',
  ])('is not what people call something: %s', (name) => {
    expect(isRolled(name)).toBe(false);
  });
});
