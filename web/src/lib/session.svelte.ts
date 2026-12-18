/**
 * Whether this tab is signed in. Login shows while `signedOut`: at load, when
 * a passcode is set and this browser has no session, and from the moment the
 * session is found to be over — a call refused with 401 `unauthorized`, or
 * the event stream dropping when the server says this browser isn't signed
 * in (sign out everywhere, a passcode change, a restore that writes secrets,
 * expiry). It goes to Login once: refusals after the first change nothing.
 * Login says why in one line, and whether changes were still waiting for the
 * server (`unsaved`, which the app answers).
 */

import { api, onSignedOut } from './api.ts';

export const SIGNED_OUT = 'You were signed out.';
export const UNSAVED_DROPPED = 'You were signed out. Unsaved changes were not kept.';
export const SIGNED_OUT_ALL = 'You signed out everywhere.';
export const SIGNED_OUT_HERE = 'You signed out.';

class Session {
  signedOut = $state(false);
  /** The one line Login shows about why, if any. */
  note = $state<string | null>(null);
  /** Whether changes are still waiting for the server (the app says). */
  unsaved: () => boolean = () => false;
  /** What a sign-out that comes while `because` runs is put down to. */
  private reason: string | null = null;
  /** Changes running that give this tab a new session (`renewing`), and whether a check waits on them. */
  private renewals = 0;
  private recheck = false;

  /** The session is over: Login, once. `note` says why; by default, whether unsaved changes were dropped. */
  end(note?: string): void {
    if (this.signedOut) return;
    this.note = note ?? this.reason ?? (this.unsaved() ? UNSAVED_DROPPED : SIGNED_OUT);
    this.signedOut = true;
  }

  /** Signed in (again): the app bootstraps. */
  begin(): void {
    this.signedOut = false;
    this.note = null;
  }

  /** Sign this browser out (the session menu): the cookie is cleared, then Login. */
  async signOut(): Promise<void> {
    await this.because(SIGNED_OUT_HERE, () => api.auth.logout());
    this.end(SIGNED_OUT_HERE);
  }

  /** Run `work` (a restore, sign out everywhere); a sign-out it causes is put in these words. */
  async because<T>(note: string, work: () => Promise<T>): Promise<T> {
    this.reason = note;
    try {
      return await work();
    } finally {
      this.reason = null;
    }
  }

  /**
   * Run `work`, which ends this tab's stream and gives it a new session (a
   * passcode set or changed here): a drop meanwhile is checked once it is
   * done, when the new cookie is in, not with the old one.
   */
  async renewing<T>(work: () => Promise<T>): Promise<T> {
    this.renewals++;
    try {
      return await work();
    } finally {
      this.renewals--;
      if (!this.renewals && this.recheck) {
        this.recheck = false;
        void this.check();
      }
    }
  }

  /**
   * After the event stream dropped: its reconnect can't say why it was refused,
   * so ask. Not signed in anymore → Login. The server unreachable → nothing yet.
   */
  async check(): Promise<void> {
    if (this.renewals) {
      this.recheck = true;
      return;
    }
    try {
      const { required, authenticated } = await api.auth.status();
      if (required && !authenticated) this.end();
    } catch {
      // Down or unreachable: the stream keeps trying
    }
  }
}

export const session = new Session();

// Any call the session check refuses ends the session
onSignedOut(() => session.end());
