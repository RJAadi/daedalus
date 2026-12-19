<!--
  Settings → Appearance: the theme (four presets, or a custom one from any key
  colour, edited in CustomTheme), Light / Dark / Auto, high contrast, motion, the page
  background (plain, dots or ruled lines on the snap grid) and the size of
  code, with a preview. Each saves as it is picked.
-->
<script lang="ts">
  import type { Settings } from '@daedalus/shared';
  import { lineHeightFor } from '../../code/cmSetup.ts';
  import { app } from '../../lib/state.svelte.ts';
  import { customTheme } from '../../theme/custom.ts';
  import { FLUENT_PRIMARY } from '../../theme/fluent.ts';
  import { PRESETS } from '../../theme/presets.ts';
  import Icon from '../../ui/Icon.svelte';
  import IconButton from '../../ui/IconButton.svelte';
  import Segmented from '../../ui/Segmented.svelte';
  import Switch from '../../ui/Switch.svelte';
  import { radioKeys } from '../radioKeys.ts';
  import { saveSettings } from '../save.ts';
  import CustomTheme from './CustomTheme.svelte';

  type Preset = Settings['theme']['preset'];
  type Background = Settings['page']['background'];

  const PRESET_KEYS = ['communication', 'teal', 'sunset', 'berry'] as const;
  const TILES: Preset[] = [...PRESET_KEYS, 'custom'];
  const BACKGROUNDS: { value: Background; label: string }[] = [
    { value: 'plain', label: 'Plain' },
    { value: 'dots', label: 'Dots' },
    { value: 'ruled', label: 'Ruled' },
  ];
  /** Code text size, in px. */
  const CODE_MIN = 12;
  const CODE_MAX = 18;

  const uid = $props.id();
  const theme = $derived(app.settings.theme);
  const page = $derived(app.settings.page);

  // ---- Theme ----

  /** The custom editor is open (the Custom tile picked, saved or not). */
  let editing = $state(false);
  /** The key being tried; null until one is picked or typed. */
  let candidate = $state<string | null>(null);
  let opened = false;
  $effect(() => {
    if (opened) return;
    opened = true;
    editing = theme.preset === 'custom';
    candidate = theme.customKey;
  });

  function pickPreset(preset: Preset) {
    if (preset === 'custom') {
      editing = true;
      candidate ??= theme.customKey ?? FLUENT_PRIMARY.blue;
      return;
    }
    editing = false;
    candidate = theme.customKey;
    if (preset !== theme.preset) void saveSettings(app, { theme: { preset } });
  }

  const shown = $derived<Preset>(editing ? 'custom' : theme.preset);

  /** A tile's swatch: the primary, its container and the frame wash, as a disc. */
  function swatch(ramp: Record<number, string>): string {
    return `--a: ${ramp[80]}; --b: ${ramp[150]}; --c: ${ramp[160]}`;
  }

  const customRamp = $derived(theme.customKey ? customTheme(theme.customKey).ramp : null);

  // ---- Code text size ----

  function stepCode(by: -1 | 1) {
    const next = Math.min(CODE_MAX, Math.max(CODE_MIN, Math.round(page.codeFontSize) + by));
    if (next !== page.codeFontSize) void saveSettings(app, { page: { codeFontSize: next } });
  }
</script>

<section class="st-section" aria-labelledby="st-h-appearance">
  <h2 id="st-h-appearance">Appearance</h2>
  <p class="st-intro">Theme, motion, page background and the size of code.</p>

  <div class="st-group">
    <span class="st-cap" id="ap-th-{uid}">Theme</span>
    <div class="ap-themes" role="radiogroup" aria-labelledby="ap-th-{uid}">
      {#each TILES as key, i (key)}
        {@const preset = key === 'custom' ? null : PRESETS[key]}
        <button
          type="button"
          class="ap-theme sl"
          role="radio"
          aria-checked={shown === key}
          tabindex={shown === key ? 0 : -1}
          onclick={() => pickPreset(key)}
          onkeydown={(e) => radioKeys(e, i, TILES.length, (to) => pickPreset(TILES[to]))}
        >
          {#if preset}
            <span class="ap-sw" style={swatch(preset.ramp)} aria-hidden="true">
              {#if shown === key}<span class="ap-tick"><Icon name="check" size={16} /></span>{/if}
            </span>
            {preset.name}
          {:else}
            <span class="ap-sw" class:ap-sw-custom={!customRamp} style={customRamp ? swatch(customRamp) : undefined} aria-hidden="true">
              {#if !customRamp}<Icon name="palette" size={24} />{/if}
              {#if shown === key}<span class="ap-tick"><Icon name="check" size={16} /></span>{/if}
            </span>
            Custom
          {/if}
        </button>
      {/each}
    </div>
    {#if editing}
      <CustomTheme bind:candidate bind:editing />
    {/if}
  </div>

  <div class="st-group">
    <span class="st-cap">Mode</span>
    <Segmented
      label="Mode"
      options={[
        { value: 'light', label: 'Light', icon: 'light_mode' },
        { value: 'dark', label: 'Dark', icon: 'dark_mode' },
        { value: 'auto', label: 'Auto', icon: 'brightness_auto' },
      ]}
      value={theme.mode}
      onchange={(mode) => void saveSettings(app, { theme: { mode } })}
    />
  </div>

  <div class="st-row">
    <span class="st-label">
      <span class="st-cap" id="ap-hc-{uid}">High contrast</span>
      <span class="st-hint" id="ap-hc-h-{uid}">Darker text and stronger outlines in light mode, brighter ones in dark.</span>
    </span>
    <Switch
      checked={theme.highContrast}
      labelledby="ap-hc-{uid}"
      describedby="ap-hc-h-{uid}"
      onchange={(highContrast) => void saveSettings(app, { theme: { highContrast } })}
    />
  </div>

  <div class="st-group">
    <span class="st-label">
      <span class="st-cap">Motion</span>
      <span class="st-hint">With reduced motion, brief fades stay and nothing moves; with motion off, every change is instant. By default this follows the system’s reduce-motion setting.</span>
    </span>
    <Segmented
      label="Motion"
      options={[
        { value: 'system', label: 'Same as the system' },
        { value: 'full', label: 'Full' },
        { value: 'reduced', label: 'Reduced' },
        { value: 'off', label: 'Off' },
      ]}
      value={app.settings.display.motion}
      onchange={(motion) => void saveSettings(app, { display: { motion } })}
    />
  </div>

  <hr class="st-sep" />

  <div class="st-group">
    <span class="st-label">
      <span class="st-cap" id="ap-bg-{uid}">Page background</span>
      <span class="st-hint">Dots and lines sit on the 8 px snap grid. With Ruled, boxes made or moved put their text on the lines.</span>
    </span>
    <div class="ap-bgs" role="radiogroup" aria-labelledby="ap-bg-{uid}">
      {#each BACKGROUNDS as bg, i (bg.value)}
        <button
          type="button"
          class="ap-bg"
          role="radio"
          aria-checked={page.background === bg.value}
          tabindex={page.background === bg.value ? 0 : -1}
          onclick={() => page.background !== bg.value && void saveSettings(app, { page: { background: bg.value } })}
          onkeydown={(e) =>
            radioKeys(e, i, BACKGROUNDS.length, (to) => {
              const value = BACKGROUNDS[to].value;
              if (value !== page.background) void saveSettings(app, { page: { background: value } });
            })}
        >
          <span class="ap-bg-prev" data-bg={bg.value} aria-hidden="true"></span>
          {bg.label}
        </button>
      {/each}
    </div>
  </div>

  <div class="st-group">
    <span class="st-label">
      <span class="st-cap" id="ap-cs-{uid}">Code text size</span>
      <span class="st-hint">Applies to every code block.</span>
    </span>
    <div class="ap-step" role="group" aria-labelledby="ap-cs-{uid}">
      <IconButton
        size="sm"
        icon="remove"
        iconSize={20}
        ariaLabel="Smaller"
        tip="Smaller"
        disabled={page.codeFontSize <= CODE_MIN}
        onclick={() => stepCode(-1)}
      />
      <output class="ap-step-v" aria-live="polite">{page.codeFontSize} px</output>
      <IconButton
        size="sm"
        icon="add"
        iconSize={20}
        ariaLabel="Larger"
        tip="Larger"
        disabled={page.codeFontSize >= CODE_MAX}
        onclick={() => stepCode(1)}
      />
    </div>
    <div class="ap-code" style:--code-size="{page.codeFontSize}px" style:--code-line="{lineHeightFor(page.codeFontSize)}px" aria-hidden="true">
      <div class="ap-code-head">Shell</div>
      <pre class="ap-code-body"><span class="t-var">$ kubectl</span> get pods <span class="t-attr">-n</span> kube-system <span class="t-attr">-o</span> wide
coredns-5d78c9869d-x7k2p   <span class="t-str">1/1</span>   Running</pre>
    </div>
  </div>
</section>

<style>
  .ap-themes {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
  }

  .ap-theme {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    width: 120px;
    padding: 14px 8px 10px;
    border: 0;
    border-radius: var(--shape-lgi);
    background-color: var(--md-sys-color-surface-container);
    font: 500 13px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
  }

  .ap-theme[aria-checked='true'] {
    box-shadow: inset 0 0 0 2px var(--md-sys-color-primary);
    color: var(--md-sys-color-on-surface);
  }

  /* The theme as a disc: half its primary, a quarter its container, a quarter the frame wash */
  .ap-sw {
    position: relative;
    display: grid;
    place-items: center;
    width: 48px;
    height: 48px;
    border-radius: 50%;
    background: conic-gradient(from -90deg, var(--a) 0 50%, var(--b) 50% 75%, var(--c) 75%);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--md-sys-color-on-surface) 8%, transparent);
  }

  .ap-sw-custom {
    background: none;
    box-shadow: inset 0 0 0 1.5px var(--md-sys-color-outline-strong, var(--md-sys-color-outline));
    color: var(--md-sys-color-on-surface-variant);
  }

  .ap-tick {
    position: absolute;
    right: -4px;
    bottom: -4px;
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: var(--md-sys-color-primary);
    color: var(--md-sys-color-on-primary);
  }

  .ap-bgs {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
  }

  .ap-bg {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: 0;
    border: 0;
    border-radius: var(--shape-md);
    background: none;
    font: 500 13px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
  }

  .ap-bg[aria-checked='true'] {
    color: var(--md-sys-color-on-surface);
  }

  .ap-bg:focus-visible {
    outline: 0;
  }

  .ap-bg:focus-visible .ap-bg-prev {
    outline: 2px solid var(--md-sys-color-primary);
    outline-offset: 2px;
  }

  /* A piece of the page with the background on it, drawn as the canvas draws it */
  .ap-bg-prev {
    width: 112px;
    height: 72px;
    border-radius: var(--shape-md);
    background-color: var(--sheet);
    box-shadow: inset 0 0 0 1px var(--md-sys-color-outline-variant);
    transition: box-shadow var(--dur-short4) linear;
  }

  .ap-bg:hover .ap-bg-prev {
    box-shadow: inset 0 0 0 1px var(--md-sys-color-outline);
  }

  .ap-bg-prev[data-bg='dots'] {
    background-image: radial-gradient(circle at 1px 1px, var(--dot) 1px, transparent 1.6px);
    background-position: 7px 7px;
    background-size: var(--dot-pitch) var(--dot-pitch);
  }

  .ap-bg-prev[data-bg='ruled'] {
    background-image: linear-gradient(to bottom, transparent calc(var(--rule-pitch) - 1px), var(--rule) calc(var(--rule-pitch) - 1px));
    background-size: 100% var(--rule-pitch);
  }

  .ap-bg[aria-checked='true'] .ap-bg-prev {
    box-shadow: inset 0 0 0 2px var(--md-sys-color-primary);
  }

  .ap-step {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0 4px;
    border: 1px solid var(--md-sys-color-outline);
    border-radius: var(--shape-full);
  }

  .ap-step-v {
    min-width: 56px;
    font: 500 14px/20px var(--font-ui);
    font-variant-numeric: tabular-nums;
    text-align: center;
  }

  /* A code block's look, at the size chosen (the Exact-Code Rule: no ligatures, geometric advances) */
  .ap-code {
    width: 100%;
    max-width: 560px;
    overflow: hidden;
    border-radius: var(--shape-md);
    background: var(--code-bg);
    color: var(--md-sys-color-on-surface);
  }

  .ap-code-head {
    display: flex;
    align-items: center;
    height: 40px;
    padding: 0 16px;
    font: 500 13px/20px var(--font-ui);
  }

  .ap-code-body {
    margin: 0;
    padding: 4px 16px 12px;
    overflow-x: auto;
    font: 400 var(--code-size)/var(--code-line) var(--font-code);
    font-variant-ligatures: none;
    font-feature-settings: 'calt' 0, 'liga' 0;
    text-rendering: geometricPrecision;
    tab-size: 4;
    white-space: pre;
  }

  .t-var {
    color: var(--hl-variable);
  }

  .t-attr {
    color: var(--hl-attribute);
  }

  .t-str {
    color: var(--hl-string);
  }
</style>
