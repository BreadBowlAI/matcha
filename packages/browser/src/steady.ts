import { setTimeout as sleep } from 'node:timers/promises';

/**
 * Not the site's doing. A container that starts, a VPN or another Wi-Fi is enough: the browser then
 * drops everything that is on its way.
 */
const DROPPED =
  /ERR_(?:NETWORK_CHANGED|NETWORK_IO_SUSPENDED|INTERNET_DISCONNECTED|CONNECTION_(?:RESET|CLOSED))/;
/** Such a change often comes as a few, right after each other. */
const WAITS_MS = [100, 600];

/**
 * Chromium shows a page of its own for that, and after a while it asks for the same one again by itself. On a
 * slow computer, both can come when the next try is on its way.
 */
const LATE =
  /Navigation to "([^"]+)" is interrupted by another navigation to "(?:chrome-error:|\1")/;
/** So many of those for one try. One after the other can come, and a page that never stops is another problem. */
const MOST_LATE = 3;

/** Asks again when the connection was lost on the way. Only for what changes nothing. */
export async function steady<T>(ask: () => Promise<T>): Promise<T> {
  const attempt = async () => {
    for (let late = 0; ; late++) {
      try {
        return await ask();
      } catch (error) {
        if (late === MOST_LATE || !LATE.test(String(error))) throw error;
      }
    }
  };
  for (const ms of WAITS_MS) {
    try {
      return await attempt();
    } catch (error) {
      if (!DROPPED.test(String(error))) throw error;
    }
    await sleep(ms);
  }
  return attempt();
}
