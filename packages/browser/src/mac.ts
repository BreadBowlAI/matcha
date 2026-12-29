import { execFile } from 'node:child_process';
import { basename } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** How long one watch goes on. Then a new one takes over, so that it never grows for days. */
const ROUND_MS = 3 * 60_000;
const FIND_MS = 25;
const AGAIN_MS = 1000;
const FILES_MS = 600;

/**
 * Puts one program away whenever a window of it shows. A Mac tells everyone which windows there are, and not
 * what is in them, so nobody has to allow this.
 */
const HIDE = `
ObjC.import('AppKit');
ObjC.import('CoreGraphics');
const ON_SCREEN = 1;
function run([id]) {
  const pid = Number(id), end = Date.now() + ${ROUND_MS};
  const shows = () =>
    (ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(ON_SCREEN, 0))) || []).some(
      (one) => one.kCGWindowOwnerPID === pid && one.kCGWindowLayer === 0 &&
        one.kCGWindowBounds.Width > 200 && one.kCGWindowBounds.Height > 200,
    );
  let soon = Date.now() + 5000;
  while (Date.now() < end) {
    if (shows()) {
      const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
      if (app && !app.isNil()) app.hide;
      soon = Date.now() + 2000;
    }
    delay(Date.now() < soon ? 0.03 : 0.15);
  }
}`;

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
  for (;;) {
    // When it can't, it tries again. Only the signal ends it.
    await run('osascript', ['-l', 'JavaScript', '-e', HIDE, program], { signal }).catch(() =>
      sleep(AGAIN_MS, undefined, { signal }),
    );
  }
}

/**
 * Settles when someone has closed the last window. A program on a Mac goes on without any. But Chromium lets
 * go of the profile then, and not before a download is done, or while a window is only put away. The windows
 * themselves don't tell: it keeps some that nobody ever sees.
 */
export async function lastWindowClosed(
  program: number,
  profile: string,
  signal: AbortSignal,
): Promise<void> {
  const inside = `/${basename(profile)}/Default/`;
  let had = false;
  for (let none = 0; none < 2; ) {
    await sleep(FILES_MS, undefined, { signal });
    const files = await filesOf(program, signal);
    const isOpen = files.includes(inside);
    // No answer at all says nothing about the window.
    none = had && files && !isOpen ? none + 1 : 0;
    had ||= isOpen;
  }
}

/** What a program has open at this moment, one file on each line. */
async function filesOf(program: number, signal: AbortSignal): Promise<string> {
  // It is always there on a Mac, but not every PATH says where.
  const env = { ...process.env, PATH: `${process.env.PATH}:/usr/sbin` };
  const all = ['-w', '-n', '-P', '-p', `${program}`, '-Fn'];
  return run('lsof', all, { env, signal, maxBuffer: 1 << 26 }).then(
    ({ stdout }) => stdout,
    () => '',
  );
}
