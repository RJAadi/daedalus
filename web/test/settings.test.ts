/**
 * Settings: the six sections and the sheet that holds them (focus kept in it,
 * Escape closes it and focus goes back to the Settings button, the rail's
 * arrow keys), what each section saves, and the danger actions, which ask
 * first and do nothing until confirmed. About shows what the server says and
 * links nowhere outside the app.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('../src/lib/api.ts', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  const { mergeSettings } = await import('../src/lib/settings.ts');
  const { DEFAULT_SETTINGS } = await import('@daedalus/shared');
  // The server answers a change with the settings it now has
  let saved = structuredClone(DEFAULT_SETTINGS);
  return {
    ...actual,
    api: {
      about: vi.fn(async () => ({
        version: '0.1.0',
        drawioVersion: '33.0.2',
        dataDir: '/var/lib/daedalus',
        dbSizeBytes: 159_744,
        assetsSizeBytes: 2_516_582,
        counts: { notebooks: 4, sections: 9, pages: 31, boxes: 120, diagrams: 3, images: 1 },
      })),
      backups: {
        list: vi.fn(async () => [{ name: 'daedalus-20261218-030000.zip', size: 3584, createdAt: '2026-12-18T02:00:00.000Z' }]),
        create: vi.fn(),
        remove: vi.fn(async () => ({ ok: true })),
        downloadUrl: (name: string) => `/api/backups/${name}`,
        restore: vi.fn(async () => ({ ok: true, safetyBackup: 'daedalus-20261218-090000-safety.zip' })),
      },
      security: {
        setPasscode: vi.fn(async () => ({ ok: true })),
        removePasscode: vi.fn(async () => ({ ok: true })),
        signOutAll: vi.fn(async () => ({ ok: true })),
      },
      settings: { patch: vi.fn(async (change: Parameters<typeof mergeSettings>[1]) => (saved = mergeSettings(saved, change))) },
      bootstrap: vi.fn(),
      trash: { list: vi.fn(async () => []) },
    },
  };
});

import sprite from '../src/assets/icons/material-symbols.svg?raw';
import { api } from '../src/lib/api.ts';
import { session } from '../src/lib/session.svelte.ts';
import { app } from '../src/lib/state.svelte.ts';
import { SECTIONS, sectionFor } from '../src/settings/sections.ts';
import SettingsSheet from '../src/settings/SettingsSheet.svelte';
import About from '../src/settings/sections/About.svelte';
import Appearance from '../src/settings/sections/Appearance.svelte';
import Backup from '../src/settings/sections/Backup.svelte';
import Security from '../src/settings/sections/Security.svelte';
import { SAVE_FIRST_MS, saveFirst } from '../src/settings/saveFirst.ts';
import { snackbar } from '../src/ui/snackbar.svelte.ts';
import { saver } from '../src/sync/saver.svelte.ts';
import { BACKUP_MAX_BYTES } from '@daedalus/shared';
import ConfirmHost from '../src/ui/ConfirmHost.svelte';
import { confirms } from '../src/ui/confirm.svelte.ts';
import { bootstrap } from './fixtures/tree.ts';

const mocked = api as unknown as {
  backups: Record<string, ReturnType<typeof vi.fn>>;
  security: Record<string, ReturnType<typeof vi.fn>>;
  settings: { patch: ReturnType<typeof vi.fn> };
};

beforeAll(() => {
  // jsdom has no Web Animations (the sheet's transitions) and lays nothing out
  Element.prototype.animate = vi.fn(() => ({ finished: Promise.resolve(), cancel() {}, onfinish: null }) as unknown as Animation);
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get(this: HTMLElement) {
      return this.parentElement;
    },
  });
});

beforeEach(() => {
  app.load(bootstrap());
});

afterEach(() => {
  confirms.current?.answer(false);
  vi.clearAllMocks();
  session.begin();
  document.body.innerHTML = '';
});

const settle = () => new Promise((r) => setTimeout(r, 0));
const press = (target: EventTarget, key: string) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
/** The confirm dialog up now, once it is. */
const question = (name: string) => waitFor(() => screen.getByRole('alertdialog', { name }));

describe('Settings sections', () => {
  it('are the six, in the rail’s order, each with an icon in the sprite', () => {
    expect(SECTIONS.map((s) => s.label)).toEqual(['Appearance', 'Editor', 'Security', 'Backup & restore', 'Trash', 'About']);
    expect(new Set(SECTIONS.map((s) => s.id)).size).toBe(6);
    for (const s of SECTIONS) expect(sprite, s.icon).toContain(`id="i-${s.icon}"`);
  });

  it('an id it doesn’t know opens Appearance', () => {
    expect(sectionFor('trash').label).toBe('Trash');
    expect(sectionFor('nothing').id).toBe('appearance');
  });
});

describe('the Settings sheet', () => {
  let settingsButton: HTMLButtonElement;
  let onclose: ReturnType<typeof vi.fn>;
  let rerender: (props: Record<string, unknown>) => Promise<void>;

  beforeEach(async () => {
    settingsButton = document.body.appendChild(document.createElement('button'));
    onclose = vi.fn();
    const props = { open: true, section: 'editor' as const, reduced: true, returnFocus: settingsButton, onclose };
    ({ rerender } = render(SettingsSheet, { props }));
    await tick();
    await settle();
  });

  const sheet = () => screen.getByRole('dialog', { name: 'Settings' });
  const nav = (name: string) => screen.getByRole('button', { name });

  it('opens on the section it was on, with the focus on it in the rail', () => {
    expect(nav('Editor').getAttribute('aria-current')).toBe('page');
    expect(document.activeElement).toBe(nav('Editor'));
    expect(screen.getByRole('heading', { level: 2, name: 'Editor' })).toBeTruthy();
  });

  it('the rail’s arrow keys move through the sections, wrapping, and Home and End go to the ends; a click opens one', async () => {
    press(nav('Editor'), 'ArrowDown');
    expect(document.activeElement).toBe(nav('Security'));
    press(nav('Security'), 'End');
    expect(document.activeElement).toBe(nav('About'));
    press(nav('About'), 'ArrowDown');
    expect(document.activeElement).toBe(nav('Appearance'));
    press(nav('Appearance'), 'ArrowUp');
    expect(document.activeElement).toBe(nav('About'));
    press(nav('About'), 'Home');
    expect(document.activeElement).toBe(nav('Appearance'));

    await fireEvent.click(nav('Backup & restore'));
    expect(nav('Backup & restore').getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('heading', { level: 2, name: 'Backup & restore' })).toBeTruthy();
  });

  it('Escape closes it, and the focus goes back to the Settings button', async () => {
    const close = screen.getByRole('button', { name: 'Close settings' });
    close.focus();
    press(close, 'Escape');
    expect(onclose).toHaveBeenCalledOnce();
    await rerender({ open: false });
    await settle();
    expect(document.activeElement).toBe(settingsButton);
  });

  it('takes back the focus that falls out of it onto the page', async () => {
    const close = screen.getByRole('button', { name: 'Close settings' });
    close.focus();
    // What the browser does when the focused button goes disabled or is removed
    close.blur();
    await settle();
    expect(document.activeElement).toBe(sheet());
  });

  it('leaves the focus alone when a confirm dialog is open above it', async () => {
    render(ConfirmHost);
    void confirms.ask({ title: 'Empty Trash?', confirmLabel: 'Empty Trash', danger: true });
    const dialog = await question('Empty Trash?');
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(document.activeElement).toBe(cancel);
    cancel.blur();
    await settle();
    expect(document.activeElement).not.toBe(sheet());
    expect(dialog.isConnected).toBe(true);
  });

  it('takes the keys when the focus is on <body> with no focusout, so the page behind never sees them', async () => {
    const onPage = vi.fn();
    window.addEventListener('keydown', onPage);
    try {
      const gone = sheet().appendChild(document.createElement('button'));
      gone.focus();
      gone.remove();
      await settle();
      press(document.body, 'j');
      expect(document.activeElement).toBe(sheet());
      expect(onPage).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', onPage);
    }
  });
});

describe('Appearance', () => {
  beforeEach(() => render(Appearance));

  it('saves a theme, a page background and the code size as they are picked', async () => {
    await fireEvent.click(screen.getByRole('radio', { name: 'Berry' }));
    expect(mocked.settings.patch).toHaveBeenLastCalledWith({ theme: { preset: 'berry' } });
    await waitFor(() => expect(mocked.settings.patch).toHaveBeenCalledTimes(1));

    await fireEvent.click(screen.getByRole('radio', { name: 'Dots' }));
    await waitFor(() => expect(mocked.settings.patch).toHaveBeenLastCalledWith({ page: { background: 'dots' } }));
    expect(app.settings.page.background).toBe('dots');

    await fireEvent.click(screen.getByRole('button', { name: 'Larger' }));
    await waitFor(() => expect(mocked.settings.patch).toHaveBeenLastCalledWith({ page: { codeFontSize: 15 } }));
    expect(screen.getByText('15 px')).toBeTruthy();
  });

  it('keeps the code size between 12 and 18 px', async () => {
    app.load(bootstrap({ settings: { ...bootstrap().settings, page: { ...bootstrap().settings.page, codeFontSize: 18 } } }));
    await tick();
    const larger = screen.getByRole('button', { name: 'Larger' }) as HTMLButtonElement;
    expect(larger.disabled).toBe(true);
    await fireEvent.click(screen.getByRole('button', { name: 'Smaller' }));
    await waitFor(() => expect(mocked.settings.patch).toHaveBeenLastCalledWith({ page: { codeFontSize: 17 } }));
  });
});

describe('Security', () => {
  it('warns when the server listens beyond this machine and no passcode is set, without claiming more than it knows', async () => {
    app.load(bootstrap({ auth: { required: false, exposedWithoutPasscode: true } }));
    render(Security);
    const note = screen.getByRole('note').textContent!.replace(/\s+/g, ' ').trim();
    // The server knows its own address, not where a container's port is published
    expect(note).toBe(
      'Daedalus listens beyond this machine and has no passcode. If other devices can reach its port, anyone on your network can open it and change anything. Set a passcode below, or make the port reachable from this machine only.'
    );
  });

  it('says nothing of the kind on loopback', () => {
    render(Security);
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('a passcode set here makes this tab one that signs in (the Session button shows) and the warning goes', async () => {
    app.load(bootstrap({ auth: { required: false, exposedWithoutPasscode: true } }));
    render(Security);
    await fireEvent.input(screen.getByLabelText('New passcode'), { target: { value: 'correct horse' } });
    await fireEvent.input(screen.getByLabelText('New passcode again'), { target: { value: 'correct horse' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Set passcode' }));
    await waitFor(() => expect(app.auth).toEqual({ required: true, exposedWithoutPasscode: false }));
    expect(mocked.security.setPasscode).toHaveBeenCalledWith({ next: 'correct horse' });
    await tick();
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('removing the passcode and signing out everywhere ask first, and do nothing on Cancel', async () => {
    app.load(bootstrap({ auth: { required: true, exposedWithoutPasscode: false } }));
    render(ConfirmHost);
    render(Security);

    await fireEvent.input(screen.getByLabelText('Current passcode'), { target: { value: 'old one' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Remove passcode' }));
    await question('Remove the passcode?');
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await settle();
    expect(mocked.security.removePasscode).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByRole('button', { name: 'Sign out everywhere' }));
    await question('Sign out everywhere?');
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await settle();
    expect(mocked.security.signOutAll).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByRole('button', { name: 'Remove passcode' }));
    const dialog = await question('Remove the passcode?');
    await fireEvent.click(dialog.querySelector<HTMLButtonElement>('.confirm-actions button:last-child')!);
    await waitFor(() => expect(mocked.security.removePasscode).toHaveBeenCalledWith({ current: 'old one' }));
  });
});

describe('Backup & restore', () => {
  it('deleting a backup asks first; Delete backup deletes it', async () => {
    render(ConfirmHost);
    render(Backup);
    const del = await waitFor(() => screen.getByRole('button', { name: /Delete daedalus-20261218-030000\.zip|^Delete$/ }));
    await fireEvent.click(del);
    await question('Delete this backup?');
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await settle();
    expect(mocked.backups.remove).not.toHaveBeenCalled();

    await fireEvent.click(del);
    await question('Delete this backup?');
    await fireEvent.click(screen.getByRole('button', { name: 'Delete backup' }));
    await waitFor(() => expect(mocked.backups.remove).toHaveBeenCalledWith('daedalus-20261218-030000.zip'));
  });

  it('restoring from a file asks first; Restore sends it and the sheet is told', async () => {
    const onrestored = vi.fn();
    render(ConfirmHost);
    const { container } = render(Backup, { props: { onrestored } });
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(input.accept).toContain('.zip');
    const file = new File(['zip'], 'daedalus-20261201-030000.zip', { type: 'application/zip' });

    await fireEvent.change(input, { target: { files: [file] } });
    await question('Restore from this file?');
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await settle();
    expect(mocked.backups.restore).not.toHaveBeenCalled();

    await fireEvent.change(input, { target: { files: [file] } });
    const dialog = await question('Restore from this file?');
    await fireEvent.click(dialog.querySelector<HTMLButtonElement>('.confirm-actions button:last-child')!);
    await waitFor(() => expect(onrestored).toHaveBeenCalledOnce());
    expect(mocked.backups.restore).toHaveBeenCalledWith(file);
  });

  it('while a restore goes, a status line says what it is restoring from; it clears when done', async () => {
    let answer!: (r: { ok: boolean; safetyBackup: string }) => void;
    mocked.backups.restore.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    render(ConfirmHost);
    const { container } = render(Backup);
    const status = container.querySelector('.bk-status')!;
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent?.trim()).toBe('');
    const file = new File(['zip'], 'daedalus-20261201-030000.zip', { type: 'application/zip' });
    await fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    const dialog = await question('Restore from this file?');
    await fireEvent.click(dialog.querySelector<HTMLButtonElement>('.confirm-actions button:last-child')!);
    await waitFor(() => expect(status.textContent).toBe('Restoring from daedalus-20261201-030000.zip (3 B)…'));
    expect(screen.getByRole('button', { name: 'Restore from a file' }).hasAttribute('disabled')).toBe(true);
    answer({ ok: true, safetyBackup: 'daedalus-20261218-090000-safety.zip' });
    await waitFor(() => expect(status.textContent?.trim()).toBe(''));
  });

  it('a file over the 1 GB limit is refused here, before anything is asked or sent', async () => {
    snackbar.dismiss();
    const flush = vi.spyOn(saver, 'flush');
    render(ConfirmHost);
    const { container } = render(Backup);
    const file = new File(['zip'], 'huge.zip', { type: 'application/zip' });
    Object.defineProperty(file, 'size', { value: BACKUP_MAX_BYTES + 1 });
    await fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    await settle();
    expect(snackbar.message).toBe('That file is over the 1 GB limit. Nothing was changed.');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(flush).not.toHaveBeenCalled();
    expect(mocked.backups.restore).not.toHaveBeenCalled();
    flush.mockRestore();
  });
});

describe('before a restore, this tab’s changes go first', () => {
  const UNSAVED = 'Some changes haven’t been saved yet. Restoring replaces them too.';
  const zip = () => new File(['zip'], 'daedalus-20261201-030000.zip', { type: 'application/zip' });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('waits for them to be saved, then asks; the restore goes once confirmed', async () => {
    let saved!: () => void;
    const flush = vi.spyOn(saver, 'flush').mockReturnValue(new Promise<void>((resolve) => (saved = resolve)));
    vi.spyOn(saver, 'hasAnyPending').mockReturnValue(false);
    render(ConfirmHost);
    const { container } = render(Backup);
    await fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [zip()] } });
    expect(flush).toHaveBeenCalledOnce();
    await settle();
    expect(screen.queryByRole('alertdialog')).toBeNull();

    saved();
    const dialog = await question('Restore from this file?');
    expect(dialog.textContent).not.toContain(UNSAVED);
    await fireEvent.click(dialog.querySelector<HTMLButtonElement>('.confirm-actions button:last-child')!);
    await waitFor(() => expect(mocked.backups.restore).toHaveBeenCalledOnce());
  });

  it('says so when some can’t be saved (offline, refused, or still going after 10 s): the restore replaces them too', async () => {
    vi.spyOn(saver, 'flush').mockResolvedValue();
    vi.spyOn(saver, 'hasAnyPending').mockReturnValue(true);
    render(ConfirmHost);
    const { container } = render(Backup);
    await fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [zip()] } });
    const dialog = await question('Restore from this file?');
    expect(screen.getByText(UNSAVED)).toBeTruthy();
    expect(dialog.getAttribute('aria-describedby')?.split(' ')).toHaveLength(2);
  });

  it('waits at most 10 s', async () => {
    vi.useFakeTimers();
    const stuck = { flush: () => new Promise<void>(() => {}), hasAnyPending: () => true };
    let answer: boolean | null = null;
    void saveFirst(stuck).then((unsaved) => (answer = unsaved));
    await vi.advanceTimersByTimeAsync(SAVE_FIRST_MS - 1);
    expect(answer).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(answer).toBe(true);
    expect(SAVE_FIRST_MS).toBe(10_000);
  });
});

describe('About', () => {
  it('shows the versions, where the data is, its size and what is in it, and links nowhere outside the app', async () => {
    const { container } = render(About);
    await waitFor(() => screen.getByText('/var/lib/daedalus'));
    expect(screen.getByText('33.0.2, served from this server')).toBeTruthy();
    expect(screen.getByText('4 notebooks · 9 sections · 31 pages · 3 diagrams · 1 image')).toBeTruthy();
    expect(screen.getByText('156 KB')).toBeTruthy();
    // The version once, in the facts; the intro says what the app is
    expect(container.querySelector('.st-intro')!.textContent).toBe('Self-hosted notes for one person, with all of their data on this server.');
    expect(screen.getByText('Version').nextElementSibling!.textContent).toBe('0.1.0');
    expect(screen.getByRole('row', { name: /draw\.io Apache-2\.0/ })).toBeTruthy();
    for (const el of Array.from(container.querySelectorAll('[href], [src]'))) {
      expect(el.getAttribute('href') ?? el.getAttribute('src')).not.toMatch(/^(https?:)?\/\//);
    }
  });

  it('shows the whole Apache License, the new rows, and links the build’s licence file of every bundled package', async () => {
    render(About);
    for (const name of ['TensorFlow.js (inside vscode-languagedetection)', 'guesslang (its detection model)']) {
      expect(screen.getByRole('row', { name: new RegExp(name.replace(/[().]/g, '\\$&')) }), name).toBeTruthy();
    }
    const apache = screen.getByText('Apache License 2.0', { selector: 'summary' }).closest('details')!;
    expect(apache.querySelector('.ab-text')!.textContent).toContain('END OF TERMS AND CONDITIONS');
    const link = screen.getByRole('link', { name: 'THIRD-PARTY-LICENSES.txt' });
    expect(link.getAttribute('href')).toBe('/THIRD-PARTY-LICENSES.txt');
    expect(link.closest('p')!.textContent!.replace(/\s+/g, ' ').trim()).toBe(
      'Every package bundled into the web app, with its version and its own licence files: THIRD-PARTY-LICENSES.txt'
    );
  });

  it('when its details can’t be loaded, still shows the version the app loaded with, and says the rest couldn’t be', async () => {
    vi.mocked(api.about).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    app.version = '0.1.0-rc.2';
    render(About);
    await waitFor(() => screen.getByText('Couldn’t load the data directory, sizes and contents. Open About again to retry.'));
    expect(screen.getByText('Version').nextElementSibling!.textContent).toBe('0.1.0-rc.2');
    expect(screen.queryByText('Data directory')).toBeNull();
  });
});
