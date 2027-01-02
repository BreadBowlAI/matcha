/** How much each may say, so that all together fit. Short ones leave room for the others. */
export function shareOf(texts: string[], most: number): number {
  const sizes = texts.map((text) => text.length).toSorted((a, b) => a - b);
  let left = most;
  for (const [at, size] of sizes.entries()) {
    const share = Math.floor(left / (sizes.length - at));
    if (size > share) return share;
    left -= size;
  }
  return Number.POSITIVE_INFINITY;
}
