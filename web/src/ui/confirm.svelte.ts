/**
 * Asking before a change that can't be undone (emptying the Trash, restoring
 * a backup over everything). `confirm()` puts up the
 * confirm dialog (`ConfirmHost`, at the app's root) and resolves true when the
 * confirm button is chosen, false on Cancel, Escape or the scrim. One question
 * at a time: a new one answers the one before it with Cancel.
 */

import type { Rich } from '../lib/rich.ts';

export interface ConfirmOptions {
  title: string;
  message?: Rich;
  /** A second paragraph, after the message: something to know before answering. */
  note?: Rich;
  confirmLabel: string;
  cancelLabel?: string;
  /** The confirm button is destructive: it shows in the danger colour. */
  danger?: boolean;
}

export interface ConfirmRequest extends ConfirmOptions {
  id: number;
  answer: (ok: boolean) => void;
}

class Confirms {
  current = $state<ConfirmRequest | null>(null);
  private count = 0;

  ask(options: ConfirmOptions): Promise<boolean> {
    this.current?.answer(false);
    return new Promise((resolve) => {
      const id = ++this.count;
      this.current = {
        ...options,
        id,
        answer: (ok) => {
          if (this.current?.id === id) this.current = null;
          resolve(ok);
        },
      };
    });
  }
}

export const confirms = new Confirms();

/** Ask, and resolve true when the confirm button is chosen. */
export const confirm = (options: ConfirmOptions): Promise<boolean> => confirms.ask(options);
