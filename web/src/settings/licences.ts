/**
 * The licences Settings → About shows: Daedalus's own and those of what it
 * bundles, as text that ships with the app (nothing is fetched to show them).
 * Every npm package in the build, with its own licence files, is listed in
 * THIRD-PARTY-LICENSES.txt, which the build writes beside index.html
 * (web/thirdPartyLicences.ts).
 */

import oflText from '../assets/fonts/LICENSE-google-sans-flex.txt?raw';
import apacheText from '../../../LICENSES/Apache-2.0.txt?raw';

/** The build's list of every bundled npm package and its licence texts, served beside the app. */
export const THIRD_PARTY_FILE = '/THIRD-PARTY-LICENSES.txt';

export type LicenceId = 'MIT' | 'Apache-2.0' | 'OFL-1.1' | 'CC0-1.0';

export interface Component {
  name: string;
  licence: LicenceId;
  copyright: string;
}

export const COMPONENTS: Component[] = [
  { name: 'Daedalus', licence: 'MIT', copyright: 'Copyright (c) 2026 Aadithyan JR' },
  { name: 'draw.io', licence: 'Apache-2.0', copyright: 'Copyright (c) JGraph Holdings Ltd, draw.io AG' },
  { name: 'Google Sans Flex', licence: 'OFL-1.1', copyright: 'Copyright 2025 The Google Sans Flex Project Authors' },
  { name: 'Google Sans Code', licence: 'OFL-1.1', copyright: 'Copyright 2025 The Google Sans Code Project Authors' },
  { name: 'Material Symbols', licence: 'Apache-2.0', copyright: 'Copyright 2023 Google LLC' },
  { name: 'Fluent 2 colour tokens', licence: 'MIT', copyright: 'Copyright (c) Microsoft Corporation' },
  { name: 'Svelte', licence: 'MIT', copyright: 'Copyright (c) 2016-2026 Svelte Contributors' },
  { name: 'ProseMirror', licence: 'MIT', copyright: 'Copyright (C) 2015-2017 by Marijn Haverbeke and others' },
  { name: 'CodeMirror and Lezer', licence: 'MIT', copyright: 'Copyright (C) 2018-2021 by Marijn Haverbeke and others' },
  { name: 'codemirror-lang-hcl', licence: 'MIT', copyright: 'Copyright (C) 2021 by Marijn Haverbeke and others' },
  { name: 'vscode-languagedetection', licence: 'MIT', copyright: 'Copyright (c) Microsoft Corporation' },
  { name: 'guesslang (its detection model)', licence: 'MIT', copyright: 'Copyright (c) 2021 Y. SOMDA' },
  { name: 'TensorFlow.js (inside vscode-languagedetection)', licence: 'Apache-2.0', copyright: 'Copyright 2017-2022 Google LLC' },
  { name: 'Fastify', licence: 'MIT', copyright: 'Copyright (c) 2016-present The Fastify team' },
  { name: 'Zod', licence: 'MIT', copyright: 'Copyright (c) 2025 Colin McDonnell' },
  { name: 'fflate', licence: 'MIT', copyright: 'Copyright (c) 2026 Arjun Barrett' },
  { name: 'ulid', licence: 'MIT', copyright: 'Copyright (c) 2017 Alizain Feerasta' },
  { name: 'fractional-indexing', licence: 'CC0-1.0', copyright: 'Dedicated to the public domain' },
];

const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

const CC0 = `fractional-indexing is dedicated to the public domain under Creative Commons CC0 1.0 Universal: to the extent possible under law, its author has waived all copyright and related or neighbouring rights to it.`;

/**
 * The text of each licence. The OFL's is the fonts' own: both font files
 * (LICENSE-google-sans-flex.txt, LICENSE-google-sans-code.txt) carry the same
 * text after their copyright lines, which are listed above. The Apache
 * License's is the whole licence, as LICENSES/Apache-2.0.txt has it.
 */
export const LICENCES: { id: LicenceId; name: string; text: string }[] = [
  { id: 'MIT', name: 'MIT License', text: MIT },
  { id: 'Apache-2.0', name: 'Apache License 2.0', text: apacheText.trimEnd() },
  { id: 'OFL-1.1', name: 'SIL Open Font License 1.1', text: oflText.replace(/^Copyright[^\n]*\n+/, '').trim() },
  { id: 'CC0-1.0', name: 'CC0 1.0 Universal', text: CC0 },
];
