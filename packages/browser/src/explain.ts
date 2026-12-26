import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { playwrightCli } from './own-chromium.ts';

const DOCS =
  'https://github.com/BreadBowlAI/matcha/blob/main/docs/08-security.md#the-chromium-sandbox';

/** What is special about a machine, as far as Chromium cares. */
export interface Machine {
  /** Docker and the like. */
  isContainer: boolean;
  isRoot: boolean;
  /** Ubuntu only gives a sandbox to programs that it has a profile for. */
  wantsProfile: boolean;
}

const RESTRICTS = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns';

const thisOne = (): Machine => ({
  isContainer:
    ['/.dockerenv', '/run/.containerenv'].some((path) => existsSync(path)) ||
    process.env.KUBERNETES_SERVICE_HOST !== undefined,
  isRoot: process.getuid?.() === 0,
  wantsProfile: existsSync(RESTRICTS) && readFileSync(RESTRICTS, 'utf8').trim() === '1',
});

/** Why Chromium did not start, and what to do about it. `path` is where Chromium is. */
export function explain(message: string, path: string, machine: Machine = thisOne()): string {
  const sudo = machine.isRoot ? '' : 'sudo ';
  // The message has the whole command in it, and that says "--no-sandbox" when it is off.
  if (/sandboxing failed/i.test(message)) {
    if (machine.isContainer) {
      return 'Chromium has no sandbox in this container, so it did not start. Is the container only for this job? Then it can be the wall around web pages itself: set MATCHA_UNSAFE_NO_SANDBOX=1, and type "matcha stop" once.';
    }
    if (machine.isRoot) {
      return 'Chromium has no sandbox when it runs as root, so it did not start. Use Matcha as a normal user.';
    }
    const line = machine.wantsProfile && allow(path);
    if (line) {
      return `Ubuntu blocks the sandbox of programs that it doesn't know, and Chromium does not start without one. This lets it know Matcha's Chromium. It needs your password, and only this once:\n\n  ${line}\n`;
    }
    return `Chromium's sandbox is blocked on this machine, so it did not start. What to do: ${DOCS}`;
  }
  const [, library] = /loading shared libraries: ([^\s:]+)/.exec(message) ?? [];
  if (library) {
    return `Chromium needs a library that this machine does not have: ${library}. On Debian and Ubuntu, this gets it and all the others:\n\n  ${sudo}"${process.execPath}" "${playwrightCli()}" install-deps chromium\n`;
  }
  if (/ENOENT|executable doesn't exist/i.test(message)) {
    // It is there, and what it needs to start is not: Alpine is like that.
    return existsSync(path)
      ? `This system can not run the Chromium at ${path}. Install one that is made for it, and set MATCHA_CHROMIUM to where that is.`
      : `There is no Chromium at ${path}.`;
  }
  const last = [...message.matchAll(/\[err\] (.+)/g)].at(-1)?.[1];
  return `Chromium did not start. ${last ? `It said: ${last}` : message.split('\n')[0]}`;
}

/** Tells AppArmor that this program may have a sandbox. Also the next versions of it. */
function allow(path: string): string | undefined {
  const real = existsSync(path) ? realpathSync(path) : path;
  // These mean something to the shell, or in a profile.
  if (/['"\\*?{}[\]^@$`]/.test(real)) return undefined;
  const any = real.replace(/-\d+(\/chrome-linux)[^/]*(?=\/)/, '-*$1*');
  const file = '/etc/apparmor.d/matcha-chromium';
  const profile = `abi <abi/4.0>, profile matcha-chromium "${any}" flags=(unconfined) { userns, }`;
  return `echo '${profile}' | sudo tee ${file} && sudo apparmor_parser -r ${file}`;
}
