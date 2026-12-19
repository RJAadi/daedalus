/**
 * Settings → Motion is one switch for the whole page: `data-motion`
 * on <html> for the CSS, `motion.reduced` and `motion.off` for scripts.
 * "full" animates even when the OS asks for reduced motion; "reduced" keeps
 * short fades (150 ms at most) and drops movement and scaling; "off" is
 * instant; "system" follows the OS media query as it changes (reduce means
 * "reduced").
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { applyMotion, motion } from '../src/motion/motion.svelte.ts';
import { motionLevel } from '../src/motion/tokens.ts';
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
    expect([root(), motion.reduced, motion.off]).toEqual(['full', false, false]);
  });

  it('"reduced" and "off" are two different things, whatever the OS asks', () => {
    os.set(false);
    applyMotion('reduced');
    expect([root(), motion.reduced, motion.off]).toEqual(['reduced', true, false]);
    applyMotion('off');
    expect([root(), motion.reduced, motion.off]).toEqual(['off', true, true]);
    os.set(true);
    expect([root(), motion.reduced, motion.off]).toEqual(['off', true, true]);
  });

  it('each setting has its own level', () => {
    expect((['system', 'full', 'reduced', 'off'] as const).map((s) => motionLevel(s, false))).toEqual(['full', 'full', 'reduced', 'off']);
    expect((['system', 'full', 'reduced', 'off'] as const).map((s) => motionLevel(s, true))).toEqual(['reduced', 'full', 'reduced', 'off']);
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
          if (/\[data-motion=/.test(line) && !/:root\[data-motion='(reduced|off)'\]/.test(line)) loose.push(`${rel}:${i + 1}`);
        });
    }
    expect(loose).toEqual([]);
  });
});

describe('what each level does to the CSS (app.css)', () => {
  const css = readFileSync(join(__dirname, '../src/app.css'), 'utf8');
  /** The declarations of the first rule whose selector starts with `selector`. */
  const rule = (selector: string) => {
    const at = css.indexOf(`${selector} {`) >= 0 ? css.indexOf(`${selector} {`) : css.indexOf(`${selector},`);
    expect(at, selector).toBeGreaterThanOrEqual(0);
    const open = css.indexOf('{', at);
    return css.slice(open + 1, css.indexOf('}', open));
  };
  const ms = (value: string) => (value.trim().endsWith('ms') ? parseFloat(value) : parseFloat(value) * 1000);
  const tokens = (body: string) => Object.fromEntries([...body.matchAll(/(--dur-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], ms(m[2])]));

  it('reduced: every duration token is 150 ms at most, and only fades and colour changes run', () => {
    const full = tokens(rule(':root'));
    const reduced = tokens(rule(":root[data-motion='reduced']"));
    expect(Object.keys(full).length).toBeGreaterThan(0);
    // What the reduced root sets, else the token as it is
    for (const name of Object.keys(full)) expect(reduced[name] ?? full[name], name).toBeLessThanOrEqual(150);
    const everything = rule(":root[data-motion='reduced'] *");
    const properties = /transition-property:\s*([^;!]+)/.exec(everything)?.[1].split(',').map((p) => p.trim()) ?? [];
    expect(properties).toContain('opacity');
    for (const moving of ['all', 'transform', 'translate', 'scale', 'rotate', 'grid-template-columns', 'width', 'height', 'top', 'left', 'border-radius', 'clip-path'])
      expect(properties, moving).not.toContain(moving);
    // Keyframe animations move or scale: they end at once, and what comes in with a fade fades instead
    expect(everything).toMatch(/animation-duration:\s*1ms\s*!important/);
    expect(rule(":root[data-motion='reduced'] [data-enter]")).toMatch(/animation:\s*fade-in\s+var\(--dur-fade\)/);
    expect(tokens(rule(':root'))['--dur-fade']).toBeLessThanOrEqual(150);
  });

  it('off: nothing moves or fades', () => {
    const off = rule(":root[data-motion='off'] *");
    expect(off).toMatch(/animation-duration:\s*1ms\s*!important/);
    expect(off).toMatch(/transition-duration:\s*1ms\s*!important/);
  });
});
