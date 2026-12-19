<!--
  Settings → About: the version and the draw.io version, where the data lives
  on the server and how big the database and the assets are, what is in it,
  and the licences, as text bundled with the app, with a link to the build's
  licence file of every bundled package (THIRD-PARTY-LICENSES.txt). When those
  details can't be loaded, the version the app loaded with still shows.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { api, type About } from '../../lib/api.ts';
  import { app } from '../../lib/state.svelte.ts';
  import { count, sizeWords } from '../../lib/words.ts';
  import Button from '../../ui/Button.svelte';
  import Icon from '../../ui/Icon.svelte';
  import { snackbar } from '../../ui/snackbar.svelte.ts';
  import { COMPONENTS, LICENCES, THIRD_PARTY_FILE } from '../licences.ts';

  let about = $state<About | null>(null);
  let loadFailed = $state(false);

  onMount(async () => {
    try {
      about = await api.about();
    } catch {
      loadFailed = true;
    }
  });

  async function copyDir() {
    if (!about) return;
    try {
      await navigator.clipboard.writeText(about.dataDir);
      snackbar.show({ text: 'Data directory copied' });
    } catch {
      snackbar.show({ text: 'Couldn’t copy it here' });
    }
  }

  const contents = $derived.by(() => {
    if (!about) return '';
    const c = about.counts;
    return [
      count(c.notebooks, 'notebook'),
      count(c.sections, 'section'),
      count(c.pages, 'page'),
      count(c.diagrams, 'diagram'),
      count(c.images, 'image'),
    ].join(' · ');
  });

  const canCopy = typeof navigator !== 'undefined' && !!navigator.clipboard;
</script>

<section class="st-section" aria-labelledby="st-h-about">
  <h2 id="st-h-about">About</h2>
  <p class="st-intro">Self-hosted notes for one person, with all of their data on this server.</p>

  {#if about}
    <dl class="st-facts">
      <dt>Version</dt>
      <dd>{about.version}</dd>
      <dt>draw.io</dt>
      <dd>{about.drawioVersion}, served from this server</dd>
      <dt>Data directory</dt>
      <dd class="ab-dir">
        <span class="ab-path">{about.dataDir}</span>
        {#if canCopy}
          <Button variant="text" icon="content_copy" small ariaLabel="Copy the data directory" onclick={() => void copyDir()}>Copy</Button>
        {/if}
      </dd>
      <dt>Database</dt>
      <dd>{sizeWords(about.dbSizeBytes)}</dd>
      <dt>Assets</dt>
      <dd>{sizeWords(about.assetsSizeBytes)}</dd>
      <dt>Contents</dt>
      <dd>{contents}</dd>
    </dl>
  {:else if loadFailed}
    {#if app.version}
      <dl class="st-facts">
        <dt>Version</dt>
        <dd>{app.version}</dd>
      </dl>
    {/if}
    <p class="st-hint err ab-failed">Couldn’t load the data directory, sizes and contents. Open About again to retry.</p>
  {/if}

  <hr class="st-sep" />

  <div class="st-group">
    <span class="st-label">
      <span class="st-cap" id="ab-lic-cap">Licences</span>
      <span class="st-hint">Daedalus is MIT-licensed. Everything it bundles, and its licence:</span>
    </span>
    <table class="ab-table" aria-labelledby="ab-lic-cap">
      <tbody>
        {#each COMPONENTS as c (c.name)}
          <tr>
            <th scope="row">{c.name}</th>
            <td class="ab-lic">{c.licence}</td>
            <td class="ab-copy">{c.copyright}</td>
          </tr>
        {/each}
      </tbody>
    </table>
    <div class="ab-texts">
      {#each LICENCES as l (l.id)}
        <details>
          <summary class="sl"><Icon name="arrow_right" size={20} />{l.name}</summary>
          <p class="ab-text">{l.text}</p>
        </details>
      {/each}
      <p class="st-hint ab-all">
        Every package bundled into the web app, with its version and its own licence files:
        <a href={THIRD_PARTY_FILE} target="_blank" rel="noopener">THIRD-PARTY-LICENSES.txt</a>
      </p>
    </div>
  </div>
</section>

<style>
  /* The sheet is a raised surface: primary as it reads there (4.5:1 in dark mode too), for Copy, the licence names and the link */
  .ab-dir,
  .ab-texts {
    --md-sys-color-primary: var(--primary-raised);
  }

  .ab-dir {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    margin-block: -6px;
  }

  .ab-path {
    overflow-wrap: anywhere;
  }

  .ab-failed {
    margin-bottom: 28px;
  }

  .ab-table {
    width: 100%;
    max-width: 640px;
    border-collapse: collapse;
    font: 400 14px/20px var(--font-ui);
  }

  .ab-table th,
  .ab-table td {
    padding: 6px 16px 6px 0;
    border-bottom: 1px solid var(--md-sys-color-outline-variant);
    text-align: left;
    vertical-align: top;
  }

  .ab-table tr:last-child > * {
    border-bottom: 0;
  }

  .ab-table th {
    font-weight: 500;
    color: var(--md-sys-color-on-surface);
  }

  .ab-lic {
    white-space: nowrap;
    color: var(--md-sys-color-on-surface-variant);
  }

  .ab-copy {
    color: var(--md-sys-color-on-surface-3);
  }

  .ab-texts {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    max-width: 640px;
  }

  .ab-all {
    margin: 8px 12px 0;
  }

  summary {
    display: flex;
    align-items: center;
    height: 40px;
    padding: 0 12px;
    border-radius: var(--shape-full);
    font: 500 14px/20px var(--font-ui);
    color: var(--md-sys-color-primary);
    cursor: pointer;
    list-style: none;
  }

  summary::-webkit-details-marker {
    display: none;
  }

  summary :global(.i) {
    margin: 0 6px 0 -4px;
    transition: transform var(--dur-short4) var(--ease-standard);
  }

  details[open] > summary :global(.i) {
    transform: rotate(90deg);
  }

  /* A readable measure: about 75 characters a line of the 13 px text (ch, a digit's width, runs wide here) */
  .ab-text {
    max-width: 41em;
    max-height: 320px;
    margin: 4px 0 12px;
    padding: 12px 16px;
    overflow-y: auto;
    border-radius: var(--shape-md);
    background: var(--md-sys-color-surface-container);
    font: 400 13px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
    white-space: pre-wrap;
  }
</style>
