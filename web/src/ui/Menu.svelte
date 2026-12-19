<!--
  M3 menu, hung from a button or opened at a point (the pointer), flipping at
  the window edges. Items can lead with an icon or a check mark, end with a
  shortcut hint, be disabled or destructive, or open a submenu beside them.
  Arrow keys, Home/End and type-ahead move between items; ArrowRight and
  ArrowLeft enter and leave a submenu. Rows are keyed by item id (else label),
  so when the entries are rebuilt while it is open, focus stays on the same
  item, or moves to the nearest row if that item went. Every level renders at
  the end of <body> so no page, scroll area or containment context can clip
  or offset it.
-->
<script lang="ts" module>
  export type MenuEntry =
    | { kind: 'header'; text: string; sub?: string; caption?: boolean }
    | { kind: 'separator' }
    | { kind: 'note'; text: string }
    | MenuItemEntry;

  export interface MenuItemEntry {
    kind: 'item';
    /** Stable across rebuilds, where the label can change (Pin/Unpin); the label when not set. */
    id?: string;
    label: string;
    icon?: string;
    /** Set for radio items (true on the current one), which lead with a check mark. */
    checked?: boolean;
    /** The item's keyboard shortcut, shown at the end of the row. */
    hint?: string;
    disabled?: boolean;
    /** A destructive action, in the danger colour. */
    danger?: boolean;
    /** The accessible name, when the visible label leaves something out. */
    ariaLabel?: string;
    /** A colour's marker before the label (a notebook's or section's colour): its key, painted by `data-tone`. */
    tone?: string;
    /** Opens this submenu beside the item instead of running an action. */
    submenu?: MenuEntry[];
    onselect?: () => void;
  }

  /** What a submenu knows of the menu that opened it. */
  interface Parent {
    tree: string;
    level: number;
    closeAll: (returnFocus: boolean) => void;
  }

  let trees = 0;

  const ITEMS = '[role^="menuitem"]:not([aria-disabled="true"])';

  /** Focus a menu's checked item, or its first one. */
  function focusStart(menu: Element | null) {
    const list = menu ? Array.from(menu.querySelectorAll<HTMLElement>(ITEMS)) : [];
    (list.find((b) => b.getAttribute('aria-checked') === 'true') ?? list[0])?.focus({ preventScroll: true });
  }

  interface Row {
    key: string;
    entry: MenuEntry;
  }

  /** Each entry with a key that names it, not its place: items by id or label, the rest by what they say. */
  function rowsOf(entries: MenuEntry[]): Row[] {
    const seen = new Map<string, number>();
    return entries.map((entry, i) => {
      const base =
        entry.kind === 'item' ? `item:${entry.id ?? entry.label}` : entry.kind === 'header' ? `header:${entry.text}` : `${entry.kind}:${i}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      return { key: n ? `${base}#${n}` : base, entry };
    });
  }
</script>

<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { ownLayer } from './layers.ts';
  import Menu from './Menu.svelte';
  import { placeMenu, typeaheadIndex, type MenuPlace } from './menuNav.ts';
  import { toneOf } from '../theme/swatches.ts';

  interface Props {
    /** The control the menu hangs from (or, for a submenu, the item it opens beside). */
    anchor?: HTMLElement | null;
    /** Or the point to open at, such as the pointer. */
    at?: { x: number; y: number } | null;
    entries: MenuEntry[];
    label: string;
    /** Focus the first (or checked) item on open, as for the keyboard; otherwise the menu itself takes focus. */
    focusFirst?: boolean;
    /** Where focus goes back to after Escape or a choice; the anchor when not set. */
    returnFocus?: HTMLElement | null;
    onclose: () => void;
    /** Set on a submenu by the menu that opened it. */
    parent?: Parent;
  }

  let {
    anchor = null,
    at = null,
    entries,
    label,
    focusFirst = true,
    returnFocus = null,
    onclose,
    parent,
  }: Props = $props();

  // A submenu belongs to its root menu's tree for its whole life
  const tree = untrack(() => parent?.tree) ?? `menu-${++trees}`;
  const level = untrack(() => parent?.level) ?? 0;

  let menu: HTMLDivElement;
  let pos = $state({ left: 0, top: 0, origin: 'top left' });

  const rows = $derived(rowsOf(entries));

  /** The open submenu: its row's key and the item it hangs from. */
  let sub = $state<{ key: string; item: HTMLElement } | null>(null);
  const subEntry = $derived.by(() => {
    const e = sub ? rows.find((r) => r.key === sub!.key)?.entry : null;
    return e?.kind === 'item' && e.submenu ? e : null;
  });

  // ---- Keeping focus while the entries are rebuilt ----

  let held: { key: string; index: number } | null = null;

  $effect.pre(() => {
    void rows;
    untrack(() => {
      const active = document.activeElement as HTMLElement | null;
      const i = menu && active && menu.contains(active) ? items().indexOf(active as HTMLButtonElement) : -1;
      held = i >= 0 ? { key: active!.dataset.key!, index: i } : null;
    });
  });

  $effect(() => {
    void rows;
    untrack(() => {
      const was = held;
      held = null;
      if (!was || !menu) return;
      // Still on its item (rows are keyed, so the node stayed), or sent elsewhere on purpose
      const active = document.activeElement;
      if (active && active !== document.body) return;
      // The item went with the rebuild: the same id if it came back, else the row now in its place
      const list = items();
      const same = list.find((b) => b.dataset.key === was.key);
      (same ?? list[Math.min(was.index, list.length - 1)])?.focus({ preventScroll: true });
    });
  });

  /** At the end of <body>, still its opener's: focus in it counts as focus where that is (a box's text: ui/layers.ts). */
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    const owner = anchor ?? returnFocus;
    const release = owner ? ownLayer(node, owner) : null;
    return {
      destroy: () => {
        release?.();
        node.remove();
      },
    };
  }

  function items(): HTMLButtonElement[] {
    return Array.from(menu.querySelectorAll<HTMLButtonElement>(ITEMS));
  }

  function place() {
    const where: MenuPlace | null =
      parent && anchor
        ? { kind: 'sub', rect: anchor.getBoundingClientRect() }
        : at
          ? { kind: 'point', x: at.x, y: at.y }
          : anchor
            ? { kind: 'anchor', rect: anchor.getBoundingClientRect() }
            : null;
    if (where) pos = placeMenu(where, { w: menu.offsetWidth, h: menu.offsetHeight }, { w: innerWidth, h: innerHeight });
  }

  /** Close the whole menu, from any level. */
  function closeAll(focusBack: boolean) {
    if (parent) {
      parent.closeAll(focusBack);
      return;
    }
    onclose();
    const to = returnFocus ?? anchor;
    if (focusBack && to?.isConnected) to.focus({ preventScroll: true });
  }

  async function openSub(key: string, item: HTMLElement, focus: boolean) {
    if (sub?.key !== key) sub = { key, item };
    if (!focus) return;
    await tick();
    focusStart(document.querySelector(`.menu[data-menu-tree="${tree}"][data-menu-level="${level + 1}"]`));
  }

  function closeSub(focusItem: boolean) {
    const item = sub?.item;
    sub = null;
    if (focusItem) item?.focus({ preventScroll: true });
  }

  function activate(entry: MenuItemEntry, key: string, el: HTMLElement) {
    if (entry.disabled) return;
    if (entry.submenu) {
      void openSub(key, el, true);
      return;
    }
    closeAll(true);
    entry.onselect?.();
  }

  function hover(entry: MenuItemEntry, key: string, el: HTMLElement) {
    if (entry.disabled) return;
    if (entry.submenu) {
      if (sub?.key !== key) void openSub(key, el, false);
    } else if (sub) {
      closeSub(false);
    }
  }

  let typed = '';
  let typedAt = 0;

  function onkeydown(e: KeyboardEvent) {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const key = e.key;
    if (key === 'ArrowDown') {
      e.preventDefault();
      (list[i + 1] ?? list[0])?.focus();
    } else if (key === 'ArrowUp') {
      e.preventDefault();
      (list[i - 1] ?? list[list.length - 1])?.focus();
    } else if (key === 'Home' || key === 'End') {
      e.preventDefault();
      (key === 'Home' ? list[0] : list[list.length - 1])?.focus();
    } else if (key === 'ArrowRight') {
      const rowKey = i >= 0 ? list[i].dataset.key : undefined;
      const entry = rows.find((r) => r.key === rowKey)?.entry;
      if (rowKey && entry?.kind === 'item' && entry.submenu) {
        e.preventDefault();
        void openSub(rowKey, list[i], true);
      }
    } else if ((key === 'ArrowLeft' || key === 'Escape') && parent) {
      // Leave this submenu for the item it hangs from
      e.preventDefault();
      e.stopPropagation();
      onclose();
    } else if (key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeAll(true);
    } else if (key === 'Tab') {
      closeAll(false);
    } else if (key.length === 1 && key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Type-ahead: letters typed within half a second build up a prefix
      e.preventDefault();
      e.stopPropagation();
      const now = performance.now();
      typed = now - typedAt > 500 ? key : typed + key;
      typedAt = now;
      const j = typeaheadIndex(
        list.map((b) => b.querySelector('.mi-t')?.textContent ?? ''),
        i,
        typed
      );
      if (j >= 0) list[j].focus();
    }
  }

  onMount(() => {
    place();
    if (parent) return; // the root handles focus, outside presses and the page moving

    void tick().then(() => (focusFirst ? focusStart(menu) : menu.focus({ preventScroll: true })));

    const inTree = (t: EventTarget | null) => {
      const el = t instanceof Element ? t : t instanceof Node ? t.parentElement : null;
      return !!el?.closest(`[data-menu-tree="${tree}"]`);
    };
    // Close on a press anywhere else (the anchor toggles the menu itself), or when the page moves.
    const onPointerDown = (e: Event) => {
      if (!inTree(e.target) && !(anchor && anchor.contains(e.target as Node))) closeAll(false);
    };
    const onScroll = (e: Event) => {
      if (!inTree(e.target)) closeAll(false);
    };
    const onResize = () => closeAll(false);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', onResize);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('scroll', onScroll, true);
    };
  });
</script>

<!-- Moved to the body; the hidden placeholder keeps this component's place, so a block holding it never loses track of its own nodes -->
<div class="portal-home" hidden>
  <div
    bind:this={menu}
    use:portal
    class="menu"
    role="menu"
    data-enter
    tabindex="-1"
    aria-label={label}
    data-menu-tree={tree}
    data-menu-level={level}
    style:left="{pos.left}px"
    style:top="{pos.top}px"
    style:transform-origin={pos.origin}
    {onkeydown}
  >
    {#each rows as { key, entry } (key)}
      {#if entry.kind === 'header'}
        <div class="mh" class:is-cap={entry.caption} role="presentation">
          {entry.text}
          {#if entry.sub}<span class="mh-sub">{entry.sub}</span>{/if}
        </div>
      {:else if entry.kind === 'separator'}
        <div class="md" role="separator"></div>
      {:else if entry.kind === 'note'}
        <div class="menu-note" role="presentation">{entry.text}</div>
      {:else}
        <button
          type="button"
          class="mi sl"
          class:is-current={entry.checked}
          class:is-danger={entry.danger}
          role={entry.checked !== undefined ? 'menuitemradio' : 'menuitem'}
          aria-checked={entry.checked}
          aria-disabled={entry.disabled || undefined}
          aria-haspopup={entry.submenu ? 'menu' : undefined}
          aria-expanded={entry.submenu ? sub?.key === key : undefined}
          aria-label={entry.ariaLabel}
          data-key={key}
          onclick={(e) => activate(entry, key, e.currentTarget)}
          onpointerenter={(e) => hover(entry, key, e.currentTarget)}
        >
          {#if entry.checked !== undefined}
            {#if entry.checked}<Icon name="check" size={20} />{:else}<span class="mi-pad"></span>{/if}
          {:else if entry.icon}
            <span class="mi-i"><Icon name={entry.icon} size={20} /></span>
          {/if}
          {#if entry.tone !== undefined}
            <span class="mi-tone" data-tone={toneOf(entry.tone)} aria-hidden="true"></span>
          {/if}
          <span class="mi-t">{entry.label}</span>
          {#if entry.submenu}
            <span class="mi-i"><Icon name="arrow_right" size={20} /></span>
          {:else if entry.hint}
            <span class="mi-k" aria-hidden="true">{entry.hint}</span>
          {/if}
        </button>
      {/if}
    {/each}
  </div>

  {#if sub && subEntry}
    <Menu
      anchor={sub.item}
      entries={subEntry.submenu ?? []}
      label={subEntry.label}
      parent={{ tree, level: level + 1, closeAll }}
      onclose={() => closeSub(true)}
    />
  {/if}
</div>

<style>
  .menu {
    position: fixed;
    z-index: 85;
    min-width: 216px;
    max-width: 320px;
    max-height: calc(100vh - 16px);
    overflow-y: auto;
    padding: 6px;
    border-radius: var(--shape-lg);
    background: var(--menu-bg);
    color: var(--md-sys-color-on-surface);
    box-shadow: var(--elev-3);
    outline: 0;
    /* Primary text that reads at AA on this lighter surface (theme/roles.ts raisedPrimary) */
    --md-sys-color-primary: var(--primary-raised);
    animation: menu-in var(--dur-short4) var(--ease-emphasized-decel);
  }

  @keyframes menu-in {
    from {
      opacity: 0;
      transform: scaleY(0.85);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }

  .mh {
    display: flex;
    flex-direction: column;
    padding: 8px 12px;
    font: 500 14px/20px var(--font-ui);
    color: var(--md-sys-color-on-surface);
  }

  .mh-sub {
    font: 400 12px/16px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
  }

  .mh.is-cap {
    padding: 8px 12px 4px;
    font: 500 12px/16px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
  }

  .mi {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    height: 40px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--shape-md);
    background-color: transparent;
    text-align: left;
    color: var(--md-sys-color-on-surface);
    font: 400 14px/20px var(--font-ui);
  }

  .mi-i {
    display: contents;
    color: var(--md-sys-color-on-surface-variant);
  }

  .mi-pad {
    width: 20px;
    flex: none;
  }

  /* A colour's marker, as the section list draws it, where the colour is picked */
  .mi-tone {
    flex: none;
    width: 12px;
    height: 12px;
    margin: 0 4px;
    border-radius: 50%;
    background: var(--tn);
  }

  .mi-t {
    flex: 1;
    white-space: nowrap;
  }

  .mi-k {
    min-width: 16px;
    font: 400 12px/16px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
    text-align: right;
  }

  .mi[aria-disabled='true'] {
    opacity: 0.38;
    pointer-events: none;
  }

  .mi[aria-expanded='true'] {
    --sl: 8%;
  }

  .mi.is-current {
    background-color: var(--md-sys-color-secondary-container);
    color: var(--md-sys-color-on-secondary-container);
    --sl-c: var(--md-sys-color-on-secondary-container);
  }

  .mi.is-current .mi-i,
  .mi.is-current .mi-k {
    color: var(--md-sys-color-on-secondary-container);
  }

  .mi.is-danger,
  .mi.is-danger .mi-i {
    color: var(--danger-text);
    --sl-c: var(--danger-text);
  }

  .md {
    height: 1px;
    margin: 6px 4px;
    background: var(--md-sys-color-outline-variant);
  }

  .menu-note {
    max-width: 300px;
    padding: 2px 12px 6px;
    font: 400 12px/16px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
  }

  @media (pointer: coarse) {
    .mi {
      height: 48px;
    }
  }
</style>
