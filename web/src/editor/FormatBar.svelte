<!--
  The format bar: an M3 floating toolbar over a text selection in a box (not
  in a code block), centred above it and kept inside the sheet (below it
  when there is no room above). It hides while the selection is being
  dragged out, and when the text loses focus to anything but the bar itself.

  Bold, italic, underline, strikethrough, inline code, highlight (the five
  highlight colours, or none) and link; then heading (Text, Heading 1–3),
  bulleted, numbered and checklist lists, quote; then code block. A button
  shows as on when its format is at the selection, and pressing it again
  takes the format off.

  Keys: Alt+F10 in a box's text moves focus into the bar (also with no
  selection, for the line the caret is on); arrow keys, Home and End move
  along it; Escape or Tab goes back to the text. Mod-k opens the link field
  (LinkPopover) under the selection, with or without the bar.
-->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { NodeSelection, type Command } from 'prosemirror-state';
  import type { EditorView } from 'prosemirror-view';
  import { schema } from '@daedalus/shared';
  import { isMac } from '../lib/keyboard.ts';
  import { colourName } from '../theme/fluent.ts';
  import Icon from '../ui/Icon.svelte';
  import Menu, { type MenuEntry } from '../ui/Menu.svelte';
  import {
    HIGHLIGHT_COLORS,
    codeBlockFromSelection,
    highlightAt,
    inCode,
    inQuote,
    linkAt,
    listKindAt,
    markActive,
    setHighlight,
    setLink,
    setTextBlock,
    textBlockAt,
    toggleBold,
    toggleCode,
    toggleItalic,
    toggleList,
    toggleQuote,
    toggleStrike,
    toggleUnderline,
    type HighlightColor,
    type ListKind,
    type TextBlockKind,
  } from './commands.ts';
  import type { BoxEditorHandle } from './createBoxEditor.ts';
  import { codeBlockChordLabel } from './keymap.ts';
  import LinkPopover from './LinkPopover.svelte';

  interface Props {
    /** The box being typed in (the bar stays with it while its own controls have focus). */
    editor: BoxEditorHandle | null;
    /** The sheet's scrolling view: the bar stays inside it. */
    bounds: HTMLElement | null;
  }

  let { editor, bounds }: Props = $props();
  const uid = $props.id();

  const mac = isMac();
  const { marks } = schema;

  /** Bumped on every change to the editor's state or focus, so what the bar shows follows it. */
  let version = $state(0);
  /** A selection being dragged out with the pointer: the bar waits until it is let go. */
  let selecting = $state(false);
  /** Focus is in the bar or its highlight colours. */
  let uiFocus = $state(false);
  /** Opened with Alt+F10: shown with no selection too, until focus leaves it. */
  let forced = $state(false);
  let popup = $state<'heading' | 'highlight' | 'link' | null>(null);
  /** The link field's address (the link being changed, or ''). */
  let linkHref = $state('');
  /** A popup opened from the bar's keys gives focus back to its button; one opened by pointer, to the text. */
  let viaKeys = $state(false);
  /** Bumped by scrolling and resizing, so the bar follows the selection on screen. */
  let moved = $state(0);
  let pos = $state({ left: 0, top: 0, below: false, off: false });
  let palettePos = $state({ left: 0, top: 0 });
  let anchorRect = $state({ left: 0, top: 0, width: 0, height: 0 });
  let focusIndex = $state(0);

  let bar = $state<HTMLDivElement>();
  let palette = $state<HTMLDivElement>();
  let anchor = $state<HTMLSpanElement>();
  let headingButton = $state<HTMLButtonElement>();
  let highlightButton = $state<HTMLButtonElement>();

  const key = (pc: string, macLabel: string) => (mac ? macLabel : pc);

  // ---- Following the editor ----

  $effect(() => {
    const ed = editor;
    if (!ed) return;
    const dom = ed.view.dom;
    // An editor event can come in the middle of an update: the browser blurs
    // the text as its box is taken off the page. The bar catches up just after.
    let queued = false;
    const stop = ed.listen((event) => {
      if (event === 'link') return openLink(false);
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        version++;
      });
    });
    const down = (e: PointerEvent) => {
      if (e.button === 0 && !e.shiftKey) selecting = true;
    };
    const up = () => {
      if (!selecting) return;
      selecting = false;
      version++;
    };
    const keys = (e: KeyboardEvent) => {
      if (e.key !== 'F10' || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      forced = true;
      version++;
      void tick().then(() => focusButton(0));
    };
    dom.addEventListener('pointerdown', down);
    window.addEventListener('pointerup', up, true);
    dom.addEventListener('keydown', keys);
    untrack(() => version++);
    return () => {
      stop();
      dom.removeEventListener('pointerdown', down);
      window.removeEventListener('pointerup', up, true);
      dom.removeEventListener('keydown', keys);
      popup = null;
      forced = false;
      selecting = false;
    };
  });

  $effect(() => {
    const bump = () => moved++;
    document.addEventListener('scroll', bump, true);
    window.addEventListener('resize', bump);
    return () => {
      document.removeEventListener('scroll', bump, true);
      window.removeEventListener('resize', bump);
    };
  });

  /** What the bar shows: the formats at the selection, and what can be done there. */
  const at = $derived.by(() => {
    void version;
    const view = editor?.view;
    if (!view || view.isDestroyed) return null;
    const { state } = view;
    const sel = state.selection;
    return {
      view,
      range: !sel.empty && !(sel instanceof NodeSelection),
      code: inCode(state),
      focused: view.hasFocus(),
      bold: markActive(state, marks.bold),
      italic: markActive(state, marks.italic),
      underline: markActive(state, marks.underline),
      strike: markActive(state, marks.strike),
      inlineCode: markActive(state, marks.code),
      highlight: highlightAt(state),
      link: linkAt(state),
      block: textBlockAt(state),
      list: listKindAt(state),
      quote: inQuote(state),
      can: {
        heading: ([1, 2, 3, 'paragraph'] as TextBlockKind[]).some((k) => setTextBlock(k)(state)),
        list: (kind: ListKind) => toggleList(kind)(state),
        quote: toggleQuote(state),
        codeBlock: codeBlockFromSelection(state),
      },
    };
  });

  const shown = $derived(
    !!at && !at.code && (at.range || forced) && !selecting && (at.focused || uiFocus || popup !== null)
  );

  // ---- Where it goes ----

  /** The selection on screen (the caret's place when there is none). */
  function selectionRect(view: EditorView): DOMRect {
    const { from, to, empty } = view.state.selection;
    if (!empty) {
      try {
        const a = view.domAtPos(from);
        const b = view.domAtPos(to);
        const range = document.createRange();
        range.setStart(a.node, a.offset);
        range.setEnd(b.node, b.offset);
        const r = range.getBoundingClientRect();
        if (r.width || r.height) return r;
      } catch {
        // Not something a DOM range can span: the ends below
      }
    }
    const s = view.coordsAtPos(from);
    const e = empty ? s : view.coordsAtPos(to);
    const left = Math.min(s.left, e.left);
    return new DOMRect(left, Math.min(s.top, e.top), Math.max(s.right, e.right) - left, Math.max(s.bottom, e.bottom) - Math.min(s.top, e.top));
  }

  function area() {
    const b = bounds?.getBoundingClientRect();
    return {
      left: Math.max(0, b?.left ?? 0),
      top: Math.max(0, b?.top ?? 0),
      right: Math.min(innerWidth, b?.right ?? innerWidth),
      bottom: Math.min(innerHeight, b?.bottom ?? innerHeight),
    };
  }

  $effect(() => {
    void moved;
    if (!shown || !bar || !at) return;
    const r = selectionRect(at.view);
    const b = area();
    const w = bar.offsetWidth;
    const h = bar.offsetHeight;
    const left = Math.max(b.left + 8, Math.min(r.left + r.width / 2 - w / 2, b.right - w - 8));
    let top = r.top - h - 8;
    let below = false;
    if (top < b.top + 8) {
      top = Math.min(r.bottom + 8, b.bottom - h - 8);
      below = true;
    }
    pos = { left, top, below, off: r.bottom < b.top || r.top > b.bottom };
  });

  $effect(() => {
    void moved;
    void pos;
    if (popup !== 'highlight' || !palette || !highlightButton) return;
    const r = highlightButton.getBoundingClientRect();
    const b = area();
    const w = palette.offsetWidth;
    const h = palette.offsetHeight;
    const left = Math.max(b.left + 8, Math.min(r.left + r.width / 2 - w / 2, b.right - w - 8));
    // Away from the text: above a bar that is above it, below one that is below
    const barRect = bar?.getBoundingClientRect();
    const top = pos.below ? (barRect?.bottom ?? r.bottom) + 8 : (barRect?.top ?? r.top) - h - 8;
    palettePos = { left, top };
  });

  // ---- Doing things ----

  /** Run a command on the text; focus goes back to the text unless it is in the bar (the keys stay there). */
  function run(command: Command, refocus = false) {
    const view = editor?.view;
    if (!view) return;
    command(view.state, view.dispatch, view);
    version++;
    if (refocus || !uiFocus) view.focus();
  }

  function focusButton(index: number) {
    const buttons = bar ? Array.from(bar.querySelectorAll<HTMLButtonElement>('.fmt-b:not(:disabled)')) : [];
    if (!buttons.length) return;
    const i = (index + buttons.length) % buttons.length;
    focusIndex = Array.from(bar!.querySelectorAll('.fmt-b')).indexOf(buttons[i]);
    buttons[i].focus();
  }

  function backToText() {
    forced = false;
    popup = null;
    editor?.view.focus();
  }

  function barKeys(e: KeyboardEvent) {
    const buttons = Array.from(bar!.querySelectorAll<HTMLButtonElement>('.fmt-b:not(:disabled)'));
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowLeft':
        e.preventDefault();
        focusButton(i + (e.key === 'ArrowRight' ? 1 : -1));
        return;
      case 'Home':
      case 'End':
        e.preventDefault();
        focusButton(e.key === 'Home' ? 0 : buttons.length - 1);
        return;
      case 'Escape':
      case 'Tab':
        e.preventDefault();
        e.stopPropagation();
        backToText();
        return;
    }
  }

  function focusIn() {
    uiFocus = true;
  }

  function focusOut(e: FocusEvent) {
    const to = e.relatedTarget as Node | null;
    const inside = !!to && (!!bar?.contains(to) || !!palette?.contains(to));
    uiFocus = inside;
    if (!inside && to !== editor?.view.dom && popup === null) forced = false;
  }

  /** A press on the bar or its colours keeps the text's focus and selection. */
  function hold(e: MouseEvent) {
    e.preventDefault();
  }

  // ---- Heading ----

  function openHeading(e: MouseEvent) {
    viaKeys = e.detail === 0;
    popup = popup === 'heading' ? null : 'heading';
  }

  const headingEntries = $derived.by((): MenuEntry[] => {
    if (!at) return [];
    const state = at.view.state;
    const choice = (kind: TextBlockKind, label: string, hint?: string): MenuEntry => ({
      kind: 'item',
      id: String(kind),
      label,
      hint,
      checked: at.block === kind,
      // The current kind is not something to change to, but it stays readable as the current one
      disabled: at.block !== kind && !setTextBlock(kind)(state),
      onselect: () => run(setTextBlock(kind)),
    });
    return [choice('paragraph', 'Text'), choice(1, 'Heading 1', '#'), choice(2, 'Heading 2', '##'), choice(3, 'Heading 3', '###')];
  });

  // ---- Highlight ----

  function openHighlight(e: MouseEvent) {
    viaKeys = e.detail === 0;
    popup = popup === 'highlight' ? null : 'highlight';
    if (popup && viaKeys) {
      void tick().then(() => {
        const current = palette?.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ?? palette?.querySelector<HTMLButtonElement>('button');
        current?.focus();
      });
    }
  }

  function closePalette() {
    popup = null;
    if (viaKeys) highlightButton?.focus();
  }

  function pickHighlight(color: HighlightColor | null) {
    const back = viaKeys;
    popup = null;
    run(setHighlight(color), !back);
    if (back) void tick().then(() => highlightButton?.focus());
  }

  function paletteKeys(e: KeyboardEvent) {
    const swatches = Array.from(palette!.querySelectorAll<HTMLButtonElement>('button'));
    const i = swatches.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      swatches[(i + (e.key === 'ArrowRight' ? 1 : -1) + swatches.length) % swatches.length]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      swatches[e.key === 'Home' ? 0 : swatches.length - 1]?.focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      closePalette();
      if (!viaKeys) editor?.view.focus();
    }
  }

  // A press anywhere else closes the colours
  $effect(() => {
    if (popup !== 'highlight') return;
    const outside = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!palette?.contains(t) && !highlightButton?.contains(t)) popup = null;
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  });

  // ---- Link ----

  function openLink(fromBar: boolean) {
    const view = editor?.view;
    if (!view || inCode(view.state)) return;
    viaKeys = fromBar;
    const r = selectionRect(view);
    const barRect = shown && pos.below ? bar?.getBoundingClientRect() : null;
    const bottom = Math.max(r.bottom, barRect?.bottom ?? r.bottom);
    anchorRect = { left: r.left, top: r.top, width: Math.max(1, r.width), height: Math.max(1, bottom - r.top) };
    linkHref = linkAt(view.state)?.href ?? '';
    popup = 'link';
  }

  function closeLink() {
    popup = null;
  }

  /** The bar's Link button: where the link field gives focus back when it was opened from it by the keyboard. */
  const linkButton = () => bar?.querySelector<HTMLButtonElement>('[data-b="link"]') ?? null;

  function linkDone(command: Command) {
    const back = viaKeys ? linkButton() : null;
    const view = editor?.view;
    if (!back || !view) {
      popup = null;
      return run(command, true);
    }
    // Focus out of the field first, while the field is still there to give it up
    back.focus();
    popup = null;
    command(view.state, view.dispatch, view);
    version++;
  }

  // ---- The buttons ----

  type Button = {
    id: string;
    icon: string;
    label: string;
    hint?: [string, string];
    aria?: [string, string];
    on: boolean;
    disabled?: boolean;
    popup?: 'heading' | 'highlight' | 'link';
    /** A command, not a toggle: no pressed state. */
    action?: boolean;
    press: (e: MouseEvent) => void;
  };

  const groups = $derived.by((): Button[][] => {
    if (!at) return [];
    const toggle = (command: Command) => () => run(command);
    const list = (kind: ListKind, icon: string, label: string): Button => ({
      id: kind,
      icon,
      label,
      on: at.list === kind,
      disabled: !at.can.list(kind),
      press: toggle(toggleList(kind)),
    });
    return [
      [
        { id: 'bold', icon: 'format_bold', label: 'Bold', hint: ['Ctrl+B', '⌘B'], aria: ['Control+B', 'Meta+B'], on: at.bold, press: toggle(toggleBold) },
        { id: 'italic', icon: 'format_italic', label: 'Italic', hint: ['Ctrl+I', '⌘I'], aria: ['Control+I', 'Meta+I'], on: at.italic, press: toggle(toggleItalic) },
        { id: 'underline', icon: 'format_underlined', label: 'Underline', hint: ['Ctrl+U', '⌘U'], aria: ['Control+U', 'Meta+U'], on: at.underline, press: toggle(toggleUnderline) },
        {
          id: 'strike',
          icon: 'format_strikethrough',
          label: 'Strikethrough',
          hint: ['Ctrl+Shift+X', '⌘⇧X'],
          aria: ['Control+Shift+X', 'Meta+Shift+X'],
          on: at.strike,
          press: toggle(toggleStrike),
        },
        { id: 'code', icon: 'code', label: 'Inline code', on: at.inlineCode, press: toggle(toggleCode) },
        { id: 'highlight', icon: 'ink_highlighter', label: 'Highlight', on: at.highlight !== null, popup: 'highlight', press: openHighlight },
        {
          id: 'link',
          icon: 'link',
          label: 'Link',
          hint: ['Ctrl+K', '⌘K'],
          aria: ['Control+K', 'Meta+K'],
          on: at.link !== null,
          popup: 'link',
          press: (e) => openLink(e.detail === 0),
        },
      ],
      [
        { id: 'heading', icon: 'title', label: 'Heading', on: typeof at.block === 'number', disabled: !at.can.heading, popup: 'heading', press: openHeading },
        list('bullet_list', 'format_list_bulleted', 'Bulleted list'),
        list('ordered_list', 'format_list_numbered', 'Numbered list'),
        list('task_list', 'checklist', 'Checklist'),
        { id: 'quote', icon: 'format_quote', label: 'Quote', on: at.quote, disabled: !at.can.quote, press: toggle(toggleQuote) },
      ],
      [
        {
          id: 'code_block',
          icon: 'code_blocks',
          label: 'Code block',
          hint: [codeBlockChordLabel(false), codeBlockChordLabel(true)],
          aria: ['Control+Alt+C', 'Meta+Alt+C'],
          on: false,
          action: true,
          disabled: !at.can.codeBlock,
          press: () => run(codeBlockFromSelection, true),
        },
      ],
    ];
  });

  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }
</script>

<!-- Moved to the body: the sheet's edge fade and scrolling never clip it -->
<div class="portal-home" hidden>
  <div use:portal class="fmt-layer">
    {#if shown && at}
      <!-- svelte-ignore a11y_interactive_supports_focus -->
      <div
        bind:this={bar}
        class="fmt"
        class:is-off={pos.off}
        class:is-below={pos.below}
        role="toolbar"
        data-enter
        aria-label="Format"
        aria-orientation="horizontal"
        style:left="{pos.left}px"
        style:top="{pos.top}px"
        onmousedown={hold}
        onkeydown={barKeys}
        onfocusin={focusIn}
        onfocusout={focusOut}
      >
        {#each groups as group, g (g)}
          {#if g > 0}<span class="fmt-d" aria-hidden="true"></span>{/if}
          {#each group as b, i (b.id)}
            {@const index = groups.slice(0, g).reduce((n, gr) => n + gr.length, 0) + i}
            {#if b.id === 'heading'}
              <button
                bind:this={headingButton}
                type="button"
                class="fmt-b sl"
                class:is-on={b.on}
                aria-label={b.label}
                aria-haspopup="menu"
                aria-expanded={popup === 'heading'}
                disabled={b.disabled}
                tabindex={index === focusIndex ? 0 : -1}
                data-tip={b.label}
                onclick={b.press}><Icon name={b.icon} size={20} /></button
              >
            {:else if b.id === 'highlight'}
              <button
                bind:this={highlightButton}
                type="button"
                class="fmt-b sl"
                class:is-on={b.on}
                aria-label={b.label}
                aria-expanded={popup === 'highlight'}
                aria-controls={popup === 'highlight' ? `${uid}-palette` : undefined}
                tabindex={index === focusIndex ? 0 : -1}
                data-tip={b.label}
                onclick={b.press}><Icon name={b.icon} size={20} /></button
              >
            {:else}
              <button
                type="button"
                class="fmt-b sl"
                class:is-on={b.on}
                aria-label={b.label}
                aria-pressed={b.popup || b.action ? undefined : b.on}
                aria-haspopup={b.popup ? 'dialog' : undefined}
                aria-expanded={b.popup ? popup === b.popup : undefined}
                aria-keyshortcuts={b.aria ? key(...b.aria) : undefined}
                data-b={b.id}
                disabled={b.disabled}
                tabindex={index === focusIndex ? 0 : -1}
                data-tip={b.label}
                data-tip-hint={b.hint ? key(...b.hint) : undefined}
                onclick={b.press}><Icon name={b.icon} size={20} /></button
              >
            {/if}
          {/each}
        {/each}
      </div>
    {/if}

    {#if shown && popup === 'highlight'}
      <!-- svelte-ignore a11y_interactive_supports_focus -->
      <div
        bind:this={palette}
        id="{uid}-palette"
        class="fmt fmt-colours"
        role="toolbar"
        data-enter
        aria-label="Highlight"
        style:left="{palettePos.left}px"
        style:top="{palettePos.top}px"
        onmousedown={hold}
        onkeydown={paletteKeys}
        onfocusin={focusIn}
        onfocusout={focusOut}
      >
        {#each HIGHLIGHT_COLORS as colour (colour)}
          <button
            type="button"
            class="fmt-b sl"
            aria-label={colourName(colour)}
            aria-pressed={at?.highlight === colour}
            data-tip={colourName(colour)}
            onclick={() => pickHighlight(colour)}
          >
            <span class="sw" style:--sw="var(--ink-{colour})" style:--sw-fg="var(--ink-{colour}-fg)"></span>
          </button>
        {/each}
        <span class="fmt-d" aria-hidden="true"></span>
        <button
          type="button"
          class="fmt-b sl"
          aria-label="No highlight"
          disabled={at?.highlight === null}
          data-tip="No highlight"
          onclick={() => pickHighlight(null)}
        >
          <span class="sw sw-none"><Icon name="close" size={16} /></span>
        </button>
      </div>
    {/if}

    {#if popup === 'link' && editor}
      <span
        bind:this={anchor}
        class="fmt-anchor"
        aria-hidden="true"
        style:left="{anchorRect.left}px"
        style:top="{anchorRect.top}px"
        style:width="{anchorRect.width}px"
        style:height="{anchorRect.height}px"
      ></span>
      {#if anchor}
        <LinkPopover
          {anchor}
          opener={(viaKeys && linkButton()) || editor.view.dom}
          href={linkHref}
          onapply={(href) => linkDone(setLink(href))}
          onremove={() => linkDone(setLink(null))}
          onclose={closeLink}
        />
      {/if}
    {/if}
  </div>
</div>

{#if shown && popup === 'heading' && headingButton}
  <Menu
    anchor={headingButton}
    entries={headingEntries}
    label="Heading"
    returnFocus={viaKeys ? headingButton : (editor?.view.dom ?? null)}
    onclose={() => (popup = null)}
  />
{/if}

<style>
  .fmt-layer {
    display: contents;
  }

  /* M3 floating toolbar: a pill on the menu surface, level 3 */
  .fmt {
    position: fixed;
    z-index: 60;
    display: flex;
    align-items: center;
    gap: 2px;
    height: 48px;
    padding: 4px;
    border-radius: var(--shape-full);
    background: var(--menu-bg);
    box-shadow: var(--elev-3);
    /* Primary that reads at AA on this lighter surface (focus rings) */
    --md-sys-color-primary: var(--primary-raised);
    transform-origin: bottom center;
    animation: fmt-in var(--dur-short4) var(--ease-emphasized-decel);
  }

  .fmt.is-below {
    transform-origin: top center;
  }

  .fmt.is-off {
    visibility: hidden;
  }

  @keyframes fmt-in {
    from {
      opacity: 0;
      transform: translateY(4px) scale(0.96);
    }
  }

  .fmt.is-below {
    animation-name: fmt-in-below;
  }

  @keyframes fmt-in-below {
    from {
      opacity: 0;
      transform: translateY(-4px) scale(0.96);
    }
  }

  .fmt-b {
    display: grid;
    place-items: center;
    flex: none;
    width: 40px;
    height: 40px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background-color: transparent;
    color: var(--md-sys-color-on-surface-variant);
    --sl-c: var(--md-sys-color-on-surface);
    transition: background-color var(--dur-short2) linear;
  }

  .fmt-b:focus-visible {
    outline-offset: 0;
  }

  .fmt-b.is-on,
  .fmt-b[aria-expanded='true'] {
    background-color: var(--md-sys-color-secondary-container);
    color: var(--md-sys-color-on-secondary-container);
    --sl-c: var(--md-sys-color-on-secondary-container);
  }

  .fmt-b:disabled {
    color: color-mix(in srgb, var(--md-sys-color-on-surface) 38%, transparent);
    background-image: none;
    cursor: default;
  }

  .fmt-d {
    flex: none;
    width: 1px;
    height: 24px;
    margin: 0 4px;
    background: var(--md-sys-color-outline-variant);
  }

  /* ---- The highlight colours ---- */
  .fmt-colours {
    z-index: 61;
  }

  .sw {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: var(--sw);
    /* Its own ink at a quarter: an edge for the pale ones on the menu surface */
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--sw-fg) 28%, transparent);
  }

  .fmt-b[aria-pressed='true'] .sw {
    outline: 2px solid var(--md-sys-color-primary);
    outline-offset: 2px;
  }

  .sw-none {
    background: transparent;
    box-shadow: inset 0 0 0 1px var(--md-sys-color-outline-strong);
    color: var(--md-sys-color-on-surface-variant);
  }

  .fmt-b:disabled .sw-none {
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--md-sys-color-on-surface) 24%, transparent);
    color: inherit;
  }

  /* Where the link field hangs from: the selection */
  .fmt-anchor {
    position: fixed;
    visibility: hidden;
    pointer-events: none;
  }
</style>
