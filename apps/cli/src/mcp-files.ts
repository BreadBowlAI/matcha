import { textIn } from '@matcha/core';
import type { FromPage } from '@matcha/protocol';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

export type Part = CallToolResult['content'][number];

/** All of a text ends up in front of the agent, so a long one would push everything else out. */
const MOST_LETTERS = 60_000;
/** Enough to see what it is, when the whole file is on the disk. */
const FIRST_LETTERS = 10_000;
/** In bytes, for the rest. Programs refuse an answer that is much bigger. */
const MOST_BYTES = 5_000_000;

/** What agents can look at, by how it starts in base64. Its name could be wrong about that. */
const kinds: [start: RegExp, kind: string][] = [
  [/^iVBORw0KGgo/, 'image/png'],
  [/^\/9j\//, 'image/jpeg'],
  [/^R0lGOD/, 'image/gif'],
  [/^UklGR.{7}RUJQ/, 'image/webp'],
  [/^JVBERi0/, 'application/pdf'],
];

/** What is in the files of an answer. MCP has a place for that, beside the text. */
export function partsOf(files: FromPage[], isSaved: boolean): { parts: Part[]; notices: string[] } {
  const parts: Part[] = [];
  const notices: string[] = [];
  const most = isSaved ? FIRST_LETTERS : MOST_LETTERS;
  let left = MOST_BYTES;
  for (const { name, data, size } of files) {
    const uri = `matcha://file/${encodeURIComponent(name)}`;
    const mimeType = kinds.find(([start]) => start.test(data))?.[1];
    const text = mimeType ? undefined : textIn(atob(data));
    if (text !== undefined) {
      const start = text.slice(0, most);
      parts.push({ type: 'resource', resource: { uri, text: start } });
      if (start.length < text.length) {
        notices.push(
          `${name} has ${text.length} letters, and these are the first ${start.length}.`,
        );
      }
    } else if (mimeType?.startsWith('image/') && size <= left) {
      left -= size;
      parts.push({ type: 'image', data, mimeType });
    } else if (isSaved) {
      // It is on the disk, and nobody can read it as it is.
    } else if (size > left) {
      notices.push(`${name} is too big to give you here. The matcha command line can save it.`);
    } else {
      left -= size;
      parts.push({ type: 'resource', resource: { uri, blob: data, mimeType } });
    }
  }
  return { parts, notices };
}
