/**
 * Settings → Motion is one switch for the whole page: `data-motion`
 * on <html> for the CSS, `motion.reduced` for scripts. "full" animates even
 * when the OS asks for reduced motion, "reduced" (and "off") stills it, and
 * "system" follows the OS media query as it changes.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { applyMotion, motion } from '../src/motion/motion.svelte.ts';
import { followAppearance } from '../src/theme/live.svelte.ts';
import { AppState } from '../src/lib/state.svelte.ts';
import { DEFAULT_SETTINGS } from '@daedalus/shared';
import { bootstrap } from './fixtures/tree.ts';

/** The OS setting, as a media query the page can listen to. */
const os = {
  reduce: false,
  listeners: new Set<() => void>(),
  set(reduce: boolean) {
    this.reduce = reduce;
    for (const listener of this.listeners) listener();
  },
};

beforeAll(() => {
  vi.stubGlobal('matchMedia', (query: string) => {
    const motionQuery = query.includes('prefers-reduced-motion');
    return {
      get matches() {
        return motionQuery && os.reduce;
      },
      media: query,
      addEventListener: (_type: string, listener: () => void) => motionQuery && os.listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => os.listeners.delete(listener),
    };
  });
});
afterAll(() => vi.unstubAllGlobals());

const root = () => document.documentElement.dataset.motion;

describe('one Motion switch for the page', () => {
  it('"full" animates even when the OS asks for reduced motion', () => {
    os.set(true);
    applyMotion('full');
    expect([root(), motion.reduced]).toEqual(['full', false]);
  });

  it('"reduced" and "off" still the page even when the OS asks for nothing', () => {
    os.set(false);
    applyMotion('reduced');
    expect([root(), motion.reduced]).toEqual(['reduced', true]);
    applyMotion('off');
    expect([root(), motion.reduced]).toEqual(['reduced', true]);
  });

  it('"system" follows the OS, and keeps following it as it changes', () => {
    os.set(false);
    applyMotion('system');
    expect([root(), motion.reduced]).toEqual(['full', false]);
    os.set(true);
    expect([root(), motion.reduced]).toEqual(['reduced', true]);
    os.set(false);
    expect([root(), motion.reduced]).toEqual(['full', false]);

    // Off "system", the OS changing no longer moves it
    applyMotion('full');
    os.set(true);
    expect([root(), motion.reduced]).toEqual(['full', false]);
  });

  it('follows the saved setting, including a change from another tab', () => {
    os.set(true);
    const app = new AppState();
    app.load(bootstrap());
    const stop = followAppearance(app);
    const next = (motionSetting: 'system' | 'full' | 'reduced') =>
      app.applyEvent({ type: 'settings', data: { ...structuredClone(DEFAULT_SETTINGS), display: { motion: motionSetting } } });

    next('full');
    flushSync();
    expect([root(), motion.reduced]).toEqual(['full', false]);
    next('system');
    flushSync();
    expect([root(), motion.reduced]).toEqual(['reduced', true]);
    os.set(false);
    next('reduced');
    flushSync();
    expect([root(), motion.reduced]).toEqual(['reduced', true]);
    stop();
  });
});

describe('nothing reads the OS media query on its own', () => {
  const src = join(__dirname, '../src');
  const HOOK = 'motion/motion.svelte.ts';

  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : /\.(svelte|css|ts)$/.test(name) ? [path] : [];
    });
  }

  it('no prefers-reduced-motion query, MediaQuery or per-element data-motion outside the hook', () => {
    const offenders: string[] = [];
    for (const path of files(src)) {
      const rel = relative(src, path);
      if (rel === HOOK) continue;
      const text = readFileSync(path, 'utf8');
      text.split('\n').forEach((line, i) => {
        if (/prefers-reduced-motion/.test(line)) offenders.push(`${rel}:${i + 1} reads the OS query`);
        if (/new MediaQuery\(/.test(line)) offenders.push(`${rel}:${i + 1} builds its own MediaQuery`);
        if (/\sdata-motion=\{/.test(line)) offenders.push(`${rel}:${i + 1} sets its own data-motion`);
        if (/dataset\.motion\s*=/.test(line)) offenders.push(`${rel}:${i + 1} copies data-motion`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('every reduced-motion selector is on the root', () => {
    const loose: string[] = [];
    for (const path of files(src)) {
      const rel = relative(src, path);
      readFileSync(path, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (/\[data-motion=/.test(line) && !/:root\[data-motion='reduced'\]/.test(line)) loose.push(`${rel}:${i + 1}`);
        });
    }
    expect(loose).toEqual([]);
  });
});
