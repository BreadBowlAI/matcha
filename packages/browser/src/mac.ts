import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** How long one look goes on. Then a new one takes over, so that it never grows for days. */
const ROUND_MS = 3 * 60_000;
const FIND_MS = 25;
const AGAIN_MS = 1000;

/**
 * Looks at the windows of one program from outside, which a Mac allows without asking. It sees that they are
 * there, and not what is in them.
 */
const LOOK = `
ObjC.import('AppKit');
ObjC.import('CoreGraphics');
const ALL = 0, ON_SCREEN = 1;
function run([what, id, before]) {
  const pid = Number(id), end = Date.now() + ${ROUND_MS};
  const windows = (which) =>
    (ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(which, 0))) || []).filter(
      (one) => one.kCGWindowOwnerPID === pid && one.kCGWindowLayer === 0 &&
        one.kCGWindowBounds.Width > 200 && one.kCGWindowBounds.Height > 200,
    );
  if (what === 'hide') {
    let soon = Date.now() + 5000;
    while (Date.now() < end) {
      if (windows(ON_SCREEN).length > 0) {
        const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
        if (app && !app.isNil()) app.hide;
        soon = Date.now() + 2000;
      }
      delay(Date.now() < soon ? 0.03 : 0.15);
    }
    return '';
  }
  let had = before === 'had', none = 0;
  while (Date.now() < end) {
    if (windows(ALL).length > 0) { had = true; none = 0; }
    else if (had && ++none === 2) return 'closed';
    delay(0.4);
  }
  return had ? 'had' : '';
}`;

async function look(signal: AbortSignal, ...args: string[]): Promise<string> {
  for (;;) {
    try {
      const all = ['-l', 'JavaScript', '-e', LOOK, ...args];
      return (await run('osascript', all, { signal })).stdout.trim();
    } catch {
      // Ends here when the signal is why.
      await sleep(AGAIN_MS, undefined, { signal });
    }
  }
}

/** Chromium does not say which program it is before its window is there. */
async function programOf(profile: string, signal: AbortSignal): Promise<string> {
  for (;;) {
    const { stdout } = await run('ps', ['-axo', 'pid=,command='], { signal, maxBuffer: 1 << 26 });
    const line = stdout
      .split('\n')
      .find((one) => one.includes(`--user-data-dir=${profile}`) && !one.includes('--type='));
    if (line) return line.trim().split(' ')[0] ?? '';
    await sleep(FIND_MS, undefined, { signal });
  }
}

/**
 * Puts the browser with this profile away whenever it shows, until the signal. Hiding it once is not
 * enough: it comes back with a new tab.
 */
export async function keepHidden(profile: string, signal: AbortSignal): Promise<void> {
  const program = await programOf(profile, signal);
  while (!signal.aborted) await look(signal, 'hide', program);
}

/** Settles when someone has closed the last window. A program on a Mac goes on without any. */
export async function lastWindowClosed(program: number, signal: AbortSignal): Promise<void> {
  let before = '';
  while (before !== 'closed') before = await look(signal, 'closed', `${program}`, before);
}
