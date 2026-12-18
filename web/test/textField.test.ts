import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import TextField from '../src/ui/TextField.svelte';

afterEach(() => {
  document.body.innerHTML = '';
});

/** A name field's check: refused while it is empty. */
const named = (text: string) => (text.trim() ? null : 'A notebook needs a name');

function setup(props: Record<string, unknown> = {}) {
  const onsave = vi.fn();
  render(TextField, { props: { label: 'Name', value: 'My notebook', onsave, ...props } });
  const input = document.querySelector('input')!;
  input.focus();
  return { input, onsave };
}

async function type(input: HTMLInputElement, text: string) {
  await fireEvent.input(input, { target: { value: text } });
}

describe('TextField', () => {
  it('Enter saves and focus stays in the field', async () => {
    const { input, onsave } = setup();
    await type(input, 'Work');
    await fireEvent.keyDown(input, { key: 'Enter' });
    expect(onsave).toHaveBeenCalledWith('Work');
    expect(document.activeElement).toBe(input);
    // Leaving afterwards doesn't send the same text again
    await fireEvent.blur(input);
    expect(onsave).toHaveBeenCalledTimes(1);
  });

  it('a number field hands over its text as text, checked as text', async () => {
    const check = vi.fn((text: string) => (text.trim() === '0' ? 'Not zero' : null));
    const { input, onsave } = setup({ type: 'number', value: '14', check });
    await type(input, '7');
    await fireEvent.keyDown(input, { key: 'Enter' });
    expect(check).toHaveBeenCalledWith('7');
    expect(onsave).toHaveBeenCalledWith('7');
    // Unchanged, it isn't sent again on leaving
    await type(input, '14');
    await fireEvent.blur(input);
    expect(onsave).toHaveBeenCalledTimes(1);
  });

  it('leaving the field saves a change', async () => {
    const { input, onsave } = setup();
    await type(input, 'Work');
    await fireEvent.blur(input);
    expect(onsave).toHaveBeenCalledWith('Work');
  });

  it('a refused value stays in the field with its error until the text changes, and nothing is saved', async () => {
    const { input, onsave } = setup({ check: named });
    await type(input, '   ');
    await fireEvent.keyDown(input, { key: 'Enter' });
    await tick();
    expect(onsave).not.toHaveBeenCalled();
    expect(input.value).toBe('   ');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.body.textContent).toContain('A notebook needs a name');

    // Still there after leaving the field
    await fireEvent.blur(input);
    await tick();
    expect(input.value).toBe('   ');
    expect(document.body.textContent).toContain('A notebook needs a name');
    expect(onsave).not.toHaveBeenCalled();

    // Typing clears the error; a good value saves
    await fireEvent.focus(input);
    await type(input, 'Work');
    await tick();
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(document.body.textContent).not.toContain('A notebook needs a name');
    await fireEvent.keyDown(input, { key: 'Enter' });
    expect(onsave).toHaveBeenCalledWith('Work');
  });

  it('Escape puts the saved text back, clears a refusal, and keeps focus; with nothing changed it goes on', async () => {
    const { input, onsave } = setup({ check: named });
    const outer = vi.fn();
    const onEscape = (e: KeyboardEvent) => e.key === 'Escape' && outer();
    document.body.addEventListener('keydown', onEscape);
    await type(input, '');
    await fireEvent.keyDown(input, { key: 'Enter' });
    await tick();
    expect(document.body.textContent).toContain('A notebook needs a name');

    await fireEvent.keyDown(input, { key: 'Escape' });
    await tick();
    expect(input.value).toBe('My notebook');
    expect(document.body.textContent).not.toContain('A notebook needs a name');
    expect(document.activeElement).toBe(input);
    expect(outer).not.toHaveBeenCalled();

    await fireEvent.keyDown(input, { key: 'Escape' });
    expect(outer).toHaveBeenCalledTimes(1);
    expect(onsave).not.toHaveBeenCalled();
    document.body.removeEventListener('keydown', onEscape);
  });
});
