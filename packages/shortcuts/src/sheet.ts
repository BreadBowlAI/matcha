import { key, MatchaError, originOf, sameSite } from '@matcha/protocol';
import { parse } from 'yaml';
import { z } from 'zod';

const path = z
  .string()
  .regex(/^\/(?![/\\])/, 'Must start with a single "/". A sheet can only use its own site.');
const name = z.string().regex(/^[a-z][a-z0-9_]*$/, 'Use small letters, numbers and _.');
const fields = z.record(name, z.string().min(1)).refine((f) => Object.keys(f).length > 0);

const readJson = z.strictObject({
  from: z.literal('json'),
  rows: z.string().describe('Path to the list, like data.results'),
  fields,
});

const readHtml = z.strictObject({
  from: z.literal('html'),
  rows: z.string().describe('CSS selector for one result'),
  empty: z.string().optional().describe('CSS selector that is there when nothing was found'),
  fields: fields.describe('CSS selector, or selector@attribute'),
});

const step = z.union([
  z.strictObject({ click: z.string() }),
  z.strictObject({ type: z.string(), into: z.string() }),
  z.strictObject({ press: key }),
]);

const way = z.discriminatedUnion('via', [
  z.strictObject({
    via: z.literal('request'),
    get: path,
    headers: z.record(z.string(), z.string()).default({}),
    read: z.discriminatedUnion('from', [readJson, readHtml]),
  }),
  z.strictObject({
    via: z.literal('page'),
    open: path,
    steps: z.array(step).default([]),
    read: readHtml,
  }),
]);

const shortcut = z.strictObject({
  about: z.string(),
  kind: z.enum(['read', 'write']),
  inputs: z
    .record(name, z.strictObject({ about: z.string(), optional: z.boolean().default(false) }))
    .default({}),
  ways: z.array(way).min(1),
});

const signedOut = z.strictObject({ url_includes: z.string() });

export const sheetSchema = z.strictObject({
  version: z.literal(1),
  site: z.string().regex(/^[a-z0-9.-]+(:\d+)?$/, 'Just the host, like www.example.com'),
  signed_out: signedOut.optional(),
  shortcuts: z.record(name, shortcut).default({}),
});

export type Sheet = z.output<typeof sheetSchema>;
export type Shortcut = z.output<typeof shortcut>;
export type Way = z.output<typeof way>;
export type Read = Way['read'];
export type Step = z.output<typeof step>;

/** Turns YAML text into a checked sheet, or explains what is wrong with it. */
export function parseSheet(text: string, source = 'cheat sheet'): Sheet {
  const result = sheetSchema.safeParse(parse(text));
  if (!result.success) {
    throw new MatchaError('BAD_INPUT', `${source} is not valid.\n${z.prettifyError(result.error)}`);
  }
  for (const [shortcutName, { ways, inputs }] of Object.entries(result.data.shortcuts)) {
    for (const used of ways.flatMap(placeholders)) {
      if (!Object.hasOwn(inputs, used)) {
        throw new MatchaError(
          'BAD_INPUT',
          `${source}: ${shortcutName} uses {${used}}, but has no such input.`,
        );
      }
    }
    // The agent must get the same answer shape, whichever way worked.
    const shapes = new Set(ways.map((w) => Object.keys(w.read.fields).sort().join(', ')));
    if (shapes.size > 1) {
      throw new MatchaError(
        'BAD_INPUT',
        `${source}: every way of ${shortcutName} must give the same fields. Found: ${[...shapes].join(' / ')}.`,
      );
    }
  }
  return result.data;
}

const PLACEHOLDER = /\{([a-z][a-z0-9_]*)\}/g;

function placeholders(w: Way): string[] {
  const texts =
    w.via === 'request'
      ? [w.get]
      : [w.open, ...w.steps.flatMap((s) => ('type' in s ? s.type : []))];
  return texts.flatMap((text) => [...text.matchAll(PLACEHOLDER)].map((match) => match[1] ?? ''));
}

export const fillText = (template: string, inputs: Record<string, string>) =>
  template.replaceAll(PLACEHOLDER, (_, key: string) => inputs[key] ?? '');

/** Builds the full address. Inputs are escaped, so they can't change where it points. */
export function addressFor(sheet: Sheet, way: Way, inputs: Record<string, string>): string {
  const template = way.via === 'request' ? way.get : way.open;
  const escaped = Object.fromEntries(
    Object.entries(inputs).map(([key, value]) => [key, encodeURIComponent(value)]),
  );
  const url = new URL(fillText(template, escaped), originOf(sheet.site));
  if (!sameSite(url.host, sheet.site)) {
    throw new MatchaError('NOT_ALLOWED', `This shortcut may only use ${sheet.site}.`);
  }
  return url.href;
}

/** Refuses missing or made-up inputs before anything is sent. */
export function checkInputs(shortcut: Shortcut, inputs: Record<string, string>): void {
  const missing = Object.entries(shortcut.inputs)
    .filter(([key, input]) => !input.optional && !inputs[key])
    .map(([key]) => key);
  const unknown = Object.keys(inputs).filter((key) => !Object.hasOwn(shortcut.inputs, key));
  if (missing.length > 0) {
    throw new MatchaError('BAD_INPUT', `Missing input: ${missing.join(', ')}.`);
  }
  if (unknown.length > 0) {
    throw new MatchaError('BAD_INPUT', `Unknown input: ${unknown.join(', ')}.`);
  }
}
