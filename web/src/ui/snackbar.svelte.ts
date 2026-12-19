/**
 * The snackbar: one short message at a time on the inverse surface, with an
 * optional action (Undo) and a Dismiss button. A newer message replaces the
 * one on screen. It goes after `timeoutMs` (6 s by default; 0 keeps it up
 * until it is dismissed or replaced), and while it is pointed at or has focus
 * its time stands still (WCAG 2.2.1), then carries on from what was left.
 * `ondismiss` hears when it goes (its time, Dismiss, its action), not when a
 * newer message replaces it.
 */

import { plainText, richParts, type Rich, type RichPart } from '../lib/rich.ts';

/** How long a snackbar stays up (not counting while it is pointed at or has focus). */
export const SNACK_MS = 6000;
/** Once let go, a snackbar that was held stays at least this long more. */
const SNACK_MIN_LEFT_MS = 1000;

/** A snackbar's one action, such as Undo. */
export interface SnackAction {
  label: string;
  run: () => void;
}

export interface SnackOptions {
  text: Rich;
  action?: SnackAction;
  /** How long it stays up; 0 keeps it up until dismissed. */
  timeoutMs?: number;
  /** Called once when it goes by its time or is dismissed; not when replaced. */
  ondismiss?: () => void;
}

/** The snackbar on screen. */
export interface Snack {
  id: number;
  /** The words alone. */
  message: string;
  /** The same with its bold runs (a page's title, say). */
  parts: RichPart[];
  action: SnackAction | null;
}

export class SnackbarStore {
  current = $state<Snack | null>(null);

  private timer: ReturnType<typeof setTimeout> | null = null;
  private count = 0;
  /** Time left, and when it runs out while the timer runs; Infinity stays up. */
  private left = 0;
  private due = 0;
  /** Pointed at or focused: the snackbar waits. */
  private held = false;
  /** The `ondismiss` of the message up. */
  private gone: (() => void) | null = null;

  /** The text on screen, if a snackbar is up. */
  get message(): string | null {
    return this.current?.message ?? null;
  }

  /** Show a message, replacing whatever is up. Returns its id, for dismissing just that one. */
  show({ text, action, timeoutMs = SNACK_MS, ondismiss }: SnackOptions): number {
    this.stopTimer();
    this.gone = ondismiss ?? null;
    const id = ++this.count;
    this.current = { id, message: plainText(text), parts: richParts(text), action: action ?? null };
    this.left = timeoutMs > 0 ? timeoutMs : Infinity;
    if (!this.held) this.runTimer();
    return id;
  }

  /** Hold the snackbar while it is pointed at or has focus, and let it go again. */
  hold(held: boolean): void {
    if (held === this.held) return;
    this.held = held;
    if (held) {
      this.stopTimer();
    } else if (this.current) {
      this.left = Math.max(this.left, SNACK_MIN_LEFT_MS);
      this.runTimer();
    }
  }

  /** Take the snackbar down: only that one when an id is given, so a late timer leaves a newer one up. */
  dismiss(id?: number): void {
    if (id !== undefined && this.current?.id !== id) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const gone = this.current ? this.gone : null;
    this.gone = null;
    this.current = null;
    gone?.();
  }

  private runTimer(): void {
    const id = this.current?.id;
    if (id === undefined || this.left === Infinity) return;
    this.due = Date.now() + this.left;
    this.timer = setTimeout(() => this.dismiss(id), this.left);
  }

  private stopTimer(): void {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = null;
    this.left = Math.max(0, this.due - Date.now());
  }
}

export const snackbar = new SnackbarStore();
