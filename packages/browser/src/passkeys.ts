import type { Passkey } from '@matcha/core';
import type { BrowserContext, CDPSession, Page } from 'playwright-core';
import { inFront } from './quiet.ts';

export interface Touched {
  passkey: Passkey;
  /** False when it was there already, and only used. */
  made: boolean;
  /** The account's name, as the site gave it. */
  username: string | undefined;
}

/**
 * A passkey device that is always plugged in, and that nobody touches until the agent says so.
 * It is Chromium's own. So Chromium makes sure a passkey only ever answers its own site, and
 * no page gets near the private half.
 */
export class PasskeyDevice {
  readonly #page: Page;
  readonly #session: CDPSession;
  readonly #id: string;

  private constructor(page: Page, session: CDPSession, id: string) {
    this.#page = page;
    this.#session = session;
    this.#id = id;
  }

  static async plugIn(context: BrowserContext, page: Page): Promise<PasskeyDevice> {
    const session = await context.newCDPSession(page);
    await session.send('WebAuthn.enable', { enableUI: false });
    const { authenticatorId } = await session.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        ctap2Version: 'ctap2_1',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: false,
        // These live in a vault, not in one device. Sites may know that.
        defaultBackupEligibility: true,
        defaultBackupState: true,
      },
    });
    return new PasskeyDevice(page, session, authenticatorId);
  }

  /**
   * Answers for one login while `work` runs. `work` can wait for the answer: it gets a function
   * that says what was done with a passkey, if anything, within some time. The tab is in front until then:
   * Chromium refuses passkeys to pages that nobody could see.
   */
  async touch(
    passkeys: Passkey[],
    work: (answered: (ms: number) => Promise<'made' | 'used' | undefined>) => Promise<void>,
  ): Promise<Touched | undefined> {
    const authenticatorId = this.#id;
    let last: { id: string; made: boolean } | undefined;
    let wake = () => {};
    let away = () => {};
    const heard = (made: boolean) => (event: { credential: { credentialId: string } }) => {
      last = { id: event.credential.credentialId, made: made || last?.made === true };
      away();
      wake();
    };
    const [added, asserted] = [heard(true), heard(false)];
    this.#session.on('WebAuthn.credentialAdded', added);
    this.#session.on('WebAuthn.credentialAsserted', asserted);
    const answered = async (ms: number) => {
      if (!last && ms > 0) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, ms);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
      return last && (last.made ? 'made' : 'used');
    };
    const touching = (enabled: boolean) =>
      this.#session.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled });

    try {
      for (const { id, site, key, user, count } of passkeys) {
        await this.#session.send('WebAuthn.addCredential', {
          authenticatorId,
          credential: {
            credentialId: id,
            isResidentCredential: true,
            rpId: site,
            privateKey: key,
            userHandle: user,
            signCount: count,
            backupEligibility: true,
            backupState: true,
          },
        });
      }
      await touching(true);
      away = await inFront(this.#page);
      await work(answered);
      const found = last as { id: string; made: boolean } | undefined;
      if (!found) return undefined;
      const { credentials } = await this.#session.send('WebAuthn.getCredentials', {
        authenticatorId,
      });
      const credential = credentials.find((item) => item.credentialId === found.id);
      if (!credential?.rpId) return undefined;
      return {
        made: found.made,
        username: credential.userName,
        passkey: {
          id: credential.credentialId,
          site: credential.rpId,
          key: credential.privateKey,
          user: credential.userHandle ?? '',
          count: credential.signCount,
        },
      };
    } finally {
      away();
      this.#session.off('WebAuthn.credentialAdded', added);
      this.#session.off('WebAuthn.credentialAsserted', asserted);
      // The tab may be closed by now, and then the device is gone with it.
      await touching(false).catch(() => {});
      await this.#session.send('WebAuthn.clearCredentials', { authenticatorId }).catch(() => {});
    }
  }
}
