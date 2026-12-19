<!--
  Settings → Editor: how boxes and code blocks behave while you type: snap to
  the 8 px grid, the indent width a code block uses when it has none yet,
  line numbers by default, and spell-check in text (never in code). Each
  applies at once to the open page.
-->
<script lang="ts">
  import { app } from '../../lib/state.svelte.ts';
  import Segmented from '../../ui/Segmented.svelte';
  import Switch from '../../ui/Switch.svelte';
  import { saveSettings } from '../save.ts';

  const uid = $props.id();
  const editor = $derived(app.settings.editor);
</script>

<section class="st-section" aria-labelledby="st-h-editor">
  <h2 id="st-h-editor">Editor</h2>
  <p class="st-intro">How boxes and code blocks behave while you type.</p>

  <div class="st-row">
    <span class="st-label">
      <span class="st-cap" id="ed-sn-{uid}">Snap to grid</span>
      <span class="st-hint" id="ed-sn-h-{uid}">Boxes snap to an 8 px grid. Hold Alt to place one freely.</span>
    </span>
    <Switch
      checked={editor.snap}
      labelledby="ed-sn-{uid}"
      describedby="ed-sn-h-{uid}"
      onchange={(snap) => void saveSettings(app, { editor: { snap } })}
    />
  </div>

  <div class="st-group">
    <span class="st-label">
      <span class="st-cap">Indent width</span>
      <span class="st-hint">Used when a code block has no indentation yet. JSON and YAML use 2.</span>
    </span>
    <Segmented
      label="Indent width"
      options={[
        { value: 2, label: '2 spaces' },
        { value: 4, label: '4 spaces' },
        { value: 8, label: '8 spaces' },
      ]}
      value={editor.indentWidth}
      onchange={(indentWidth) => void saveSettings(app, { editor: { indentWidth } })}
    />
  </div>

  <div class="st-row">
    <span class="st-label">
      <span class="st-cap" id="ed-ln-{uid}">Line numbers by default</span>
      <span class="st-hint" id="ed-ln-h-{uid}">Each code block can still turn them on or off from its language menu.</span>
    </span>
    <Switch
      checked={editor.lineNumbers}
      labelledby="ed-ln-{uid}"
      describedby="ed-ln-h-{uid}"
      onchange={(lineNumbers) => void saveSettings(app, { editor: { lineNumbers } })}
    />
  </div>

  <div class="st-row">
    <span class="st-label">
      <span class="st-cap" id="ed-sp-{uid}">Spell-check in text</span>
      <span class="st-hint" id="ed-sp-h-{uid}">Never inside code blocks.</span>
    </span>
    <Switch
      checked={editor.spellcheck}
      labelledby="ed-sp-{uid}"
      describedby="ed-sp-h-{uid}"
      onchange={(spellcheck) => void saveSettings(app, { editor: { spellcheck } })}
    />
  </div>
</section>
