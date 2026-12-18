<!--
  Date and time entry in the effective time zone, with optional quick picks.
  Controlled: `value` is an instant (epoch ms) or null, and every complete
  entry calls `onchange`. Date-only use (`withTime={false}`) reads and writes
  the start of the day.

  Both fields are text in the app's formats (dateTimeText.ts): the time in
  24 h, or 12 h when Settings asks, and the date as "Sun 13 Dec". The
  calendar button opens the browser's date picker for pointing at a day.
-->
<script lang="ts">
  import { dayAt as zonedDayAt, fromWallClock, wallClock } from '../lib/zoned.ts';
  import { formatDateText, formatTimeText, parseDateText, parseTimeText } from './dateTimeText.ts';
  import Icon from './Icon.svelte';

  interface Props {
    value: number | null;
    tz: string;
    now: number;
    withTime?: boolean;
    hour12?: boolean;
    /** Show quick picks: in 1 h, today 17:00, tomorrow 09:00, next Monday 09:00. */
    quick?: boolean;
    /** A time ahead: a day typed without a year that has passed is next year's. */
    future?: boolean;
    label?: string;
    onchange: (value: number | null) => void;
  }

  let { value, tz, now, withTime = true, hour12 = false, quick = false, future = true, label = 'Date', onchange }: Props = $props();

  const DEFAULT_TIME = '09:00';

  const uid = $props.id();
  const wall = $derived(value === null ? null : wallClock(value, tz));
  const today = $derived(wallClock(now, tz).date);
  /** The parsed date (YYYY-MM-DD) and time (HH:MM), and the text in the fields. */
  let date = $state('');
  let time = $state('');
  let dateText = $state('');
  let timeText = $state('');
  let dateBad = $state(false);
  let timeBad = $state(false);
  let native = $state<HTMLInputElement>();

  /** The last instant this picker sent; when it comes back as `value`, the typed text stays as typed. */
  let sent: number | null = null;

  // Follow the value from outside (a quick pick, a clear)
  $effect(() => {
    if (value !== null && value === sent) return;
    const d = wall?.date ?? '';
    const t = wall?.time ?? (withTime ? '' : '00:00');
    date = d;
    time = t;
    dateText = d ? formatDateText(d, today) : '';
    timeText = t && withTime ? formatTimeText(t, hour12) : '';
    dateBad = timeBad = false;
  });

  function commit() {
    if (!date) return;
    // A date with no time yet is saved at 09:00, and the Time field says so
    if (withTime && !time) {
      time = DEFAULT_TIME;
      timeText = formatTimeText(DEFAULT_TIME, hour12);
      timeBad = false;
    }
    const at = fromWallClock(date, withTime ? time : '00:00', tz);
    if (at === null) return;
    sent = at;
    onchange(at);
  }

  function typeDate(text: string) {
    dateText = text;
    const next = parseDateText(text, today, { future });
    if (next === null) return;
    dateBad = false;
    if (next !== date) {
      date = next;
      commit();
    }
  }

  function typeTime(text: string) {
    timeText = text;
    const next = parseTimeText(text);
    if (next === null) return;
    timeBad = false;
    if (next !== time) {
      time = next;
      commit();
    }
  }

  /** Leaving a field tidies its text, or marks it when it can't be read. */
  function leaveDate() {
    if (!dateText.trim()) return void (dateText = date ? formatDateText(date, today) : '');
    const next = parseDateText(dateText, today, { future });
    dateBad = next === null;
    if (next !== null) dateText = formatDateText(next, today);
  }

  function leaveTime() {
    if (!timeText.trim()) return void (timeText = time ? formatTimeText(time, hour12) : '');
    const next = parseTimeText(timeText);
    timeBad = next === null;
    if (next !== null) timeText = formatTimeText(next, hour12);
  }

  function onEnter(e: KeyboardEvent, leave: () => void) {
    if (e.key === 'Enter') {
      e.preventDefault();
      leave();
    }
  }

  function openCalendar() {
    if (!native) return;
    native.value = date;
    try {
      native.showPicker();
    } catch {
      native.focus();
    }
  }

  function pickedOnCalendar() {
    if (!native?.value) return;
    typeDate(native.value);
    leaveDate();
  }

  const dayAt = (offsetDays: number, hhmm: string) => zonedDayAt(now, offsetDays, hhmm, tz);
  const picks = $derived.by(() => {
    if (!quick) return [];
    const today = wallClock(now, tz);
    const toMonday = ((8 - today.weekday) % 7) || 7;
    const out: { label: string; at: number | null }[] = [];
    if (withTime) out.push({ label: 'In 1 h', at: Math.ceil((now + 3_600_000) / 60_000) * 60_000 });
    const five = dayAt(0, '17:00');
    if (withTime && five !== null && five > now + 15 * 60_000) out.push({ label: `Today ${formatTimeText('17:00', hour12)}`, at: five });
    out.push({ label: withTime ? 'Tomorrow 09:00' : 'Tomorrow', at: dayAt(1, withTime ? '09:00' : '00:00') });
    out.push({ label: withTime ? 'Monday 09:00' : 'Next Monday', at: dayAt(toMonday, withTime ? '09:00' : '00:00') });
    return out.filter((p) => p.at !== null);
  });
</script>

<div class="dtp" role="group" aria-label={label}>
  <div class="dtp-row">
    <div class="dtp-field dtp-date" class:bad={dateBad}>
      <label for="{uid}-date">Date</label>
      <input
        id="{uid}-date"
        type="text"
        autocomplete="off"
        spellcheck="false"
        placeholder="20 Dec"
        aria-invalid={dateBad}
        aria-describedby={dateBad ? `${uid}-err` : undefined}
        value={dateText}
        oninput={(e) => typeDate(e.currentTarget.value)}
        onblur={leaveDate}
        onkeydown={(e) => onEnter(e, leaveDate)}
      />
      <button type="button" class="dtp-cal sl" aria-label="Pick a day on the calendar" title="Calendar" onclick={openCalendar}>
        <Icon name="calendar_month" size={20} />
      </button>
      <input bind:this={native} class="dtp-native" type="date" tabindex="-1" aria-hidden="true" onchange={pickedOnCalendar} />
    </div>
    {#if withTime}
      <div class="dtp-field dtp-time" class:bad={timeBad}>
        <label for="{uid}-time">Time</label>
        <input
          id="{uid}-time"
          type="text"
          inputmode={hour12 ? 'text' : 'numeric'}
          autocomplete="off"
          spellcheck="false"
          placeholder={hour12 ? '5:30 PM' : '17:30'}
          aria-invalid={timeBad}
          aria-describedby={timeBad ? `${uid}-err` : undefined}
          value={timeText}
          oninput={(e) => typeTime(e.currentTarget.value)}
          onblur={leaveTime}
          onkeydown={(e) => onEnter(e, leaveTime)}
        />
      </div>
    {/if}
  </div>
  {#if dateBad || timeBad}
    <div class="dtp-err" id="{uid}-err">
      {dateBad ? 'Type a date, such as 20 Dec or 20/12' : `Type a time, such as ${hour12 ? '5:30 PM' : '17:30'}`}
    </div>
  {/if}
  {#if picks.length}
    <div class="dtp-quick">
      {#each picks as pick (pick.label)}
        <button
          type="button"
          class="dtp-pick sl"
          aria-pressed={value !== null && pick.at === value}
          onclick={() => onchange(pick.at)}>{pick.label}</button
        >
      {/each}
    </div>
  {/if}
</div>

<style>
  .dtp {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .dtp-row {
    display: flex;
    gap: 8px;
  }

  .dtp-field {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: 'label btn' 'input btn';
    align-items: center;
    column-gap: 4px;
    min-width: 0;
    padding: 6px 6px 4px 12px;
    border-radius: var(--shape-sm) var(--shape-sm) 0 0;
    background: var(--md-sys-color-surface-container);
    box-shadow: inset 0 -1px 0 var(--md-sys-color-outline-strong);
  }

  /* The date takes the room: "Wed 30 Dec 2026" against "17:30" */
  .dtp-date {
    flex: 1 1 0;
  }

  .dtp-time {
    flex: 0 0 96px;
    padding-right: 12px;
  }

  .dtp-field:focus-within {
    box-shadow: inset 0 -2px 0 var(--md-sys-color-primary);
  }

  .dtp-field.bad {
    box-shadow: inset 0 -2px 0 var(--danger-text);
  }

  .dtp-field label {
    grid-area: label;
    font: 500 12px/16px var(--font-ui);
    color: var(--md-sys-color-on-surface-3);
  }

  .dtp-field:focus-within label {
    color: var(--md-sys-color-primary);
  }

  .dtp-field.bad label {
    color: var(--danger-text);
  }

  .dtp-field input[type='text'] {
    grid-area: input;
    min-width: 0;
    height: 28px;
    padding: 0;
    border: 0;
    outline: 0;
    background: transparent;
    font: 500 15px/24px var(--font-ui);
    font-variant-numeric: tabular-nums;
    color: var(--md-sys-color-on-surface);
  }

  .dtp-field input[type='text']::placeholder {
    color: var(--md-sys-color-on-surface-3);
    font-weight: 400;
  }

  .dtp-cal {
    grid-area: btn;
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    padding: 0;
    border: 0;
    border-radius: var(--shape-full);
    background-color: transparent;
    color: var(--md-sys-color-on-surface-variant);
    --sl-c: var(--md-sys-color-on-surface-variant);
  }

  /* The browser's date input, kept only for its calendar: it opens under the button */
  .dtp-native {
    position: absolute;
    right: 6px;
    bottom: 0;
    width: 36px;
    height: 1px;
    padding: 0;
    border: 0;
    opacity: 0;
    pointer-events: none;
    color-scheme: light dark;
  }

  .dtp-err {
    margin-top: -4px;
    font: 500 12px/16px var(--font-ui);
    color: var(--danger-text);
  }

  .dtp-quick {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .dtp-pick {
    height: 32px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--shape-sm);
    box-shadow: inset 0 0 0 1px var(--md-sys-color-outline);
    background-color: transparent;
    font: 500 13px/18px var(--font-ui);
    color: var(--md-sys-color-on-surface-variant);
  }

  .dtp-pick[aria-pressed='true'] {
    box-shadow: none;
    background-color: var(--md-sys-color-secondary-container);
    color: var(--md-sys-color-on-secondary-container);
  }
</style>
