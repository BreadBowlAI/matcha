import { setTimeout as sleep } from 'node:timers/promises';

/**
 * Not the site's doing. A container that starts, a VPN or another Wi-Fi is enough: the browser then
 * drops everything that is on its way.
 */
const DROPPED =
  /ERR_(?:NETWORK_CHANGED|NETWORK_IO_SUSPENDED|INTERNET_DISCONNECTED|CONNECTION_(?:RESET|CLOSED))/;
/** Such a change often comes as a few, right after each other. */
const WAITS_MS = [100, 600];

/** Asks again when the connection was lost on the way. Only for what changes nothing. */
export async function steady<T>(ask: () => Promise<T>): Promise<T> {
  for (const ms of WAITS_MS) {
    try {
      return await ask();
    } catch (error) {
      if (!DROPPED.test(String(error))) throw error;
    }
    await sleep(ms);
  }
  return ask();
}
