import { textIn } from '@matcha/core';
import type { FromPage } from '@matcha/protocol';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

type Part = CallToolResult['content'][number];

/** All of a text ends up in front of the agent, so a long one would push everything else out. */
const MOST_LETTERS = 60_000;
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

/** An answer with files in it. MCP has a place for those of its own, beside the text. */
export function partsOf(answer: { files: FromPage[]; notices: string[] }): Part[] {
  const parts: Part[] = [];
  const notices = [...answer.notices];
  let left = MOST_BYTES;
  for (const { name, data, size } of answer.files) {
    const uri = `matcha://file/${encodeURIComponent(name)}`;
    const mimeType = kinds.find(([start]) => start.test(data))?.[1];
    const text = mimeType ? undefined : textIn(atob(data));
    if (text !== undefined) {
      const start = text.slice(0, MOST_LETTERS);
      parts.push({ type: 'resource', resource: { uri, text: start } });
      if (start.length < text.length) {
        notices.push(
          `${name} has ${text.length} letters, and these are the first ${start.length}.`,
        );
      }
    } else if (size > left) {
      notices.push(`${name} is too big to give you here. The matcha command line can save it.`);
    } else {
      left -= size;
      if (mimeType?.startsWith('image/')) parts.push({ type: 'image', data, mimeType });
      else parts.push({ type: 'resource', resource: { uri, blob: data, mimeType } });
    }
  }
  const files = answer.files.map(({ data: _, ...file }) => file);
  return [{ type: 'text', text: JSON.stringify({ ...answer, files, notices }) }, ...parts];
}
