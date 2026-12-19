import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import Figure, { FigureState } from '../src/editor/Figure.svelte';
import Viewer from '../src/image/Viewer.svelte';
import { DIAGRAM_FAILED, IMAGE_FAILED } from '../src/editor/figureWords.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('a picture that can’t be fetched', () => {
  it('in the box: an image and a diagram each say it in the one phrasing the viewer uses; the name keeps the picture’s alt', async () => {
    expect(IMAGE_FAILED).toBe('Couldn’t load the image.');
    expect(DIAGRAM_FAILED).toBe('Couldn’t load the diagram.');
    for (const [failed, alt, name] of [
      [IMAGE_FAILED, 'Cluster map', 'Couldn’t load the image. Cluster map'],
      // An alt that is only the kind's name (an image without one, a diagram) isn't said twice
      [IMAGE_FAILED, 'Image', 'Couldn’t load the image.'],
      [DIAGRAM_FAILED, 'Diagram', 'Couldn’t load the diagram.'],
    ] as const) {
      const state = new FigureState();
      state.src = '/api/assets/missing';
      state.alt = alt;
      const { unmount } = render(Figure, { props: { state, icon: 'image', failed, onresize: () => {}, onopen: () => {} } });
      await fireEvent.error(document.querySelector('img')!);
      await tick();
      // What shows is the same for every picture; what a screen reader hears names this one
      expect(screen.getByRole('img', { name }).textContent?.trim()).toBe(failed);
      unmount();
    }
  });

  it('in the viewer: the same words', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    render(Viewer, { props: { src: '/api/assets/missing', alt: 'Cluster map', onclose: () => {} } });
    await tick();
    await fireEvent.error(document.querySelector('.iv-img')!);
    await tick();
    expect(screen.getByRole('status').textContent?.trim()).toBe(IMAGE_FAILED);
  });
});
