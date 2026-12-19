import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import InlineName from '../src/nav/InlineName.svelte';
import NotebookList from '../src/nav/NotebookList.svelte';
import { notebook } from './fixtures/tree.ts';

beforeAll(() => {
  // jsdom lays nothing out
  Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('a name typed in place', () => {
  it('a rename from elsewhere while typing leaves the typed text; Enter saves it', async () => {
    const onsave = vi.fn();
    const { rerender } = render(InlineName, { props: { value: 'Identity', label: 'Section name', onsave, oncancel: vi.fn() } });
    const field = screen.getByRole('textbox', { name: 'Section name' }) as HTMLInputElement;
    expect(field.value).toBe('Identity');
    field.value = 'Identity and access';
    await fireEvent.input(field);
    await rerender({ value: 'Renamed elsewhere', label: 'Section name', onsave, oncancel: vi.fn() });
    await tick();
    expect(field.value).toBe('Identity and access');
    await fireEvent.keyDown(field, { key: 'Enter' });
    expect(onsave).toHaveBeenCalledWith('Identity and access');
  });

  it('a new notebook’s disc shows the first letter of the name as it is typed', async () => {
    render(NotebookList, {
      props: {
        notebooks: [notebook('nb', { name: 'Work' })],
        currentId: 'nb',
        mode: 'full',
        editing: 'new',
        newColour: 'teal',
        onopen: vi.fn(),
        onmenu: vi.fn(),
        onrename: vi.fn(),
        oncreate: vi.fn(),
        onsave: vi.fn(),
        oncancel: vi.fn(),
        drag: { onDrop: vi.fn() },
        onstep: vi.fn(),
      },
    });
    const field = screen.getByRole('textbox', { name: 'Notebook name' }) as HTMLInputElement;
    const disc = () => field.closest('.nb-item')!.querySelector('.nb-disc')!.textContent;
    expect(disc()).toBe('·');
    field.value = 'kubernetes';
    await fireEvent.input(field);
    expect(disc()).toBe('K');
  });
});
