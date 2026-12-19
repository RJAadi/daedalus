/**
 * The Daedalus web app's entry: global styles and fonts, the icon sprite, the
 * notebook and section colours and the last theme this browser used, all
 * before the first render, then the app.
 */

import '@fontsource-variable/google-sans-code/wght.css';
import './app.css';
import { mount } from 'svelte';
import { DEFAULT_SETTINGS } from '@daedalus/shared';
import iconSprite from './assets/icons/material-symbols.svg?raw';
import { applyTheme, storedTheme } from './theme/apply.ts';
import { installSwatches } from './theme/swatches.ts';
import { applyMotion } from './motion/motion.svelte.ts';
import { installFocusSource } from './lib/focusSource.ts';
import App from './app/App.svelte';

// Inlined, so every <use href="#i-…"> resolves at once and nothing is fetched for icons
document.body.insertAdjacentHTML('afterbegin', iconSprite);

// No flash of the wrong theme: the one applied last here, until the server's settings arrive
installSwatches();
applyTheme(storedTheme(DEFAULT_SETTINGS.theme));
applyMotion(DEFAULT_SETTINGS.display.motion);
// The title and box text show the keyboard focus ring only when focus came by key
installFocusSource();

export default mount(App, { target: document.getElementById('app')! });
