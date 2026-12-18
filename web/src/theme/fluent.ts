import type { FluentColorKey } from '@daedalus/shared';

/**
 * Fluent 2 color tokens
 * Brand ramps, neutral greys, shared colors, and status colors
 */

// Fluent's brand ramp (Communication): 16 steps, 10 darkest. The roles read it in roles.ts.
const COMMUNICATION_RAMP: Record<number, string> = {
  10: '#061724',
  20: '#082338',
  30: '#0a2e4a',
  40: '#0c3b5e',
  50: '#0e4775',
  60: '#0f548c',
  70: '#115ea3',
  80: '#0f6cbd',
  90: '#2886de',
  100: '#479ef5',
  110: '#62abf5',
  120: '#77b7f7',
  130: '#96c6fa',
  140: '#b4d6fa',
  150: '#cfe4fa',
  160: '#ebf3fc',
};

// Neutral grey ladder (Fluent colorNeutralBackground/Foreground tokens)
export const NEUTRALS = {
  4: '#0a0a0a',
  8: '#141414',
  12: '#1f1f1f',
  14: '#242424',
  16: '#292929',
  20: '#333333',
  24: '#3d3d3d',
  26: '#424242',
  38: '#616161',
  40: '#666666',
  68: '#adadad',
  82: '#d1d1d1',
  84: '#d6d6d6',
  88: '#e0e0e0',
  90: '#e6e6e6',
  92: '#ebebeb',
  94: '#f0f0f0',
  96: '#f5f5f5',
  98: '#fafafa',
  100: '#ffffff',
};

/** The twelve steps of a Fluent 2 shared colour, darkest to lightest. */
export const SHARED_STEPS = [
  'shade50',
  'shade40',
  'shade30',
  'shade20',
  'shade10',
  'primary',
  'tint10',
  'tint20',
  'tint30',
  'tint40',
  'tint50',
  'tint60',
] as const;

export type SharedStep = (typeof SHARED_STEPS)[number];
export type SharedRamp = Record<SharedStep, string>;

/**
 * Every Fluent 2 shared colour (the 49 FLUENT_COLOR_KEYS), as in @fluentui/tokens'
 * global colour palette: its steps in SHARED_STEPS order, shade50 first.
 */
const RAMP_STEPS: Record<FluentColorKey, string> = {
  darkRed:    '#130204 #230308 #420610 #590815 #690a19 #750b1c #861b2c #962f3f #ac4f5e #d69ca5 #e9c7cd #f9f0f2',
  burgundy:   '#1a0607 #310b0d #5c1519 #7d1d21 #942228 #a4262c #af393e #ba4d52 #c86c70 #e4afb2 #f0d3d4 #fbf4f4',
  cranberry:  '#200205 #3b0509 #6e0811 #960b18 #b10e1c #c50f1f #cc2635 #d33f4c #dc626d #eeacb2 #f6d1d5 #fdf3f4',
  red:        '#210809 #3f1011 #751d1f #9f282b #bc2f32 #d13438 #d7494c #dc5e62 #e37d80 #f1bbbc #f8dadb #fdf6f6',
  darkOrange: '#230900 #411200 #7a2101 #a62d01 #c43501 #da3b01 #de501c #e36537 #e9835e #f4bfab #f9dcd1 #fdf6f3',
  bronze:     '#1b0a01 #321303 #5e2405 #7f3107 #963a08 #a74109 #b2521e #bc6535 #ca8057 #e5bba4 #f1d9cc #fbf5f2',
  pumpkin:    '#200d03 #3d1805 #712d09 #9a3d0c #b6480e #ca5010 #d06228 #d77440 #df8e64 #efc4ad #f7dfd2 #fdf7f4',
  orange:     '#271002 #4a1e04 #8a3707 #bc4b09 #de590b #f7630c #f87528 #f98845 #faa06b #fdcfb4 #fee5d7 #fff9f5',
  peach:      '#291600 #4d2a00 #8f4e00 #c26a00 #e67e00 #ff8c00 #ff9a1f #ffa83d #ffba66 #ffddb3 #ffedd6 #fffaf5',
  marigold:   '#251a00 #463100 #835b00 #b27c00 #d39300 #eaa300 #edad1c #efb839 #f2c661 #f9e2ae #fcefd3 #fefbf4',
  yellow:     '#282400 #4c4400 #817400 #c0ad00 #e4cc00 #fde300 #fde61e #fdea3d #feee66 #fef7b2 #fffad6 #fffef5',
  gold:       '#1f1900 #3a2f00 #6c5700 #937700 #ae8c00 #c19c00 #c8a718 #d0b232 #dac157 #ecdfa5 #f5eece #fdfbf2',
  brass:      '#181202 #2e2103 #553e06 #745408 #89640a #986f0b #a47d1e #b18c34 #c1a256 #e0cea2 #efe4cb #fbf8f2',
  brown:      '#170e07 #2b1a0e #50301a #6c4123 #804d29 #8e562e #9c663f #a97652 #bb8f6f #ddc3b0 #edded3 #faf7f4',
  darkBrown:  '#0c0704 #170c08 #2b1710 #3a1f15 #452519 #4d291c #623a2b #784d3e #946b5c #caada3 #e3d2cb #f8f3f2',
  lime:       '#121b06 #23330b #405f14 #57811b #689920 #73aa24 #81b437 #90be4c #a4cc6c #cfe5af #e5f1d3 #f8fcf4',
  forest:     '#0c1501 #162702 #294903 #376304 #427505 #498205 #599116 #6ba02b #85b44c #bdd99b #dbebc7 #f6faf0',
  seafoam:    '#002111 #003d20 #00723b #009b51 #00b85f #00cc6a #19d279 #34d889 #5ae0a0 #a8f0cd #cff7e4 #f3fdf8',
  lightGreen: '#031a02 #063004 #0b5a08 #0e7a0b #11910d #13a10e #27ac22 #3db838 #5ec75a #a7e3a5 #cef0cd #f2fbf2',
  green:      '#031403 #052505 #094509 #0c5e0c #0e700e #107c10 #218c21 #359b35 #54b054 #9fd89f #c9eac9 #f1faf1',
  darkGreen:  '#021102 #032003 #063b06 #085108 #0a5f0a #0b6a0b #1a7c1a #2d8e2d #4da64d #9ad29a #c6e7c6 #f0f9f0',
  lightTeal:  '#001d1f #00373a #00666d #008b94 #00a5af #00b7c3 #18bfca #32c8d1 #58d3db #a6e9ed #cef3f5 #f2fcfd',
  teal:       '#001516 #012728 #02494c #026467 #037679 #038387 #159195 #2aa0a4 #4cb4b7 #9bd9db #c7ebec #f0fafa',
  darkTeal:   '#001010 #001f1f #003939 #004e4e #005c5c #006666 #0e7878 #218b8b #41a3a3 #92d1d1 #c2e7e7 #eff9f9',
  cyan:       '#00181e #002e38 #005669 #00748f #008aa9 #0099bc #18a4c4 #31afcc #56bfd7 #a4deeb #cdedf4 #f2fafc',
  steel:      '#000f12 #001b22 #00333f #004555 #005265 #005b70 #0f6c81 #237d92 #4496a9 #94c8d4 #c3e1e8 #eff7f9',
  lightBlue:  '#091823 #112d42 #20547c #2c72a8 #3487c7 #3a96dd #4fa1e1 #65ade5 #83bdeb #bfddf5 #dcedfa #f6fafe',
  blue:       '#001322 #002440 #004377 #005ba1 #006cbf #0078d4 #1a86d9 #3595de #5caae5 #a9d3f2 #d0e7f8 #f3f9fd',
  royalBlue:  '#000c16 #00172a #002c4e #003b6a #00467e #004e8c #125e9a #286fa8 #4a89ba #9abfdc #c7dced #f0f6fa',
  darkBlue:   '#000910 #00111f #002039 #002b4e #00335c #003966 #0e4a78 #215c8b #4178a3 #92b5d1 #c2d6e7 #eff4f9',
  cornflower: '#0d1126 #182047 #2c3c85 #3c51b4 #4760d5 #4f6bed #637cef #778df1 #93a4f4 #c8d1fa #e1e6fc #f7f9fe',
  navy:       '#00061d #000c36 #001665 #001e89 #0023a2 #0027b4 #173bbd #3050c6 #546fd2 #a3b2e8 #ccd5f3 #f2f4fc',
  lavender:   '#120f25 #221d46 #3f3682 #5649b0 #6656d1 #7160e8 #8172eb #9184ee #a79cf1 #d2ccf8 #e7e4fb #f9f8fe',
  purple:     '#0f0717 #1c0e2b #341a51 #46236e #532982 #5c2e91 #6b3f9e #7c52ab #9470bd #c6b1de #e0d3ed #f7f4fb',
  darkPurple: '#0a0411 #130820 #240f3c #311552 #3a1861 #401b6c #512b7e #633e8f #7e5ca7 #b9a3d3 #d8cce7 #f5f2f9',
  orchid:     '#16101d #281e37 #4c3867 #674c8c #795aa6 #8764b8 #9373c0 #a083c9 #b29ad4 #d7caea #e9e2f4 #f9f8fc',
  grape:      '#160418 #29072e #4c0d55 #671174 #7a1589 #881798 #952aa4 #a33fb1 #b55fc1 #d9a7e0 #eaceef #faf2fb',
  berry:      '#1f091d #3a1136 #6d2064 #932b88 #af33a1 #c239b3 #c94cbc #d161c4 #da7ed0 #edbbe7 #f5daf2 #fdf5fc',
  lilac:      '#1c0b1f #35153a #63276d #863593 #9f3faf #b146c2 #ba58c9 #c36bd1 #cf87da #e6bfed #f2dcf5 #fcf6fd',
  pink:       '#24091b #441232 #80215d #ad2d7e #cd3595 #e43ba6 #e750b0 #ea66ba #ef85c8 #f7c0e3 #fbddf0 #fef6fb',
  hotPink:    '#240016 #44002a #7f004e #ad006a #cc007e #e3008c #e61c99 #ea38a6 #ee5fb7 #f7adda #fbd2eb #fef4fa',
  magenta:    '#1f0013 #390024 #6b0043 #91005a #ac006b #bf0077 #c71885 #ce3293 #d957a8 #eca5d1 #f5cee6 #fcf2f9',
  plum:       '#13000c #240017 #43002b #5a003b #6b0045 #77004d #87105d #98246f #ad4589 #d696c0 #e9c4dc #faf0f6',
  beige:      '#141313 #252323 #444241 #5d5958 #6e6968 #7a7574 #8a8584 #9a9594 #afabaa #d7d4d4 #eae8e8 #faf9f9',
  mink:       '#0f0e0e #1c1b1a #343231 #474443 #54514f #5d5a58 #706d6b #84817e #9e9b99 #cecccb #e5e4e3 #f8f8f8',
  silver:     '#151818 #282d2e #4a5356 #657174 #78868a #859599 #92a1a5 #a0aeb1 #b3bfc2 #d8dfe0 #eaeeef #fafbfb',
  platinum:   '#111314 #1f2426 #3b4447 #505c60 #5f6d71 #69797e #79898d #89989d #a0adb2 #cdd6d8 #e4e9ea #f8f9fa',
  anchor:     '#090a0b #111315 #202427 #2b3135 #333a3f #394146 #4d565c #626c72 #808a90 #bcc3c7 #dbdfe1 #f6f7f8',
  charcoal:   '#090909 #111111 #202020 #2b2b2b #333333 #393939 #515151 #686868 #888888 #c4c4c4 #dfdfdf #f7f7f7',
};

/** The shared colours' ramps, by key and step. */
export const SHARED_RAMPS = Object.fromEntries(
  Object.entries(RAMP_STEPS).map(([key, steps]) => {
    const hex = steps.split(' ');
    return [key, Object.fromEntries(SHARED_STEPS.map((step, i) => [step, hex[i]]))];
  })
) as Record<FluentColorKey, SharedRamp>;

/**
 * The other presets' ramps, built from a Fluent shared colour so the steps the
 * roles read (roles.ts) hold the tokens the reference gives each theme: light
 * primary shade10 on step 80, its container tint50 (150) with shade40 text
 * (30); dark primary tint30 (100) with shade40 text (10), its container
 * shade30 (40) with tint50 text; and the light page (160) between tint50 and
 * tint60, as color-mix(tint50 62%, white). Steps between repeat a neighbour.
 */
function presetRamp(key: FluentColorKey): Record<number, string> {
  const c = SHARED_RAMPS[key];
  const page = mixPage(c.tint50);
  return {
    10: c.shade40, 20: c.shade40, 30: c.shade40, 40: c.shade30, 50: c.shade20, 60: c.shade20, 70: c.shade10, 80: c.shade10,
    90: c.tint20, 100: c.tint30, 110: c.tint40, 120: c.tint40, 130: c.tint50, 140: c.tint50, 150: c.tint50, 160: page,
  };
}

/** color-mix(in srgb, hex 62%, white), as a hex colour. */
function mixPage(hex: string): string {
  return `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.62 + 255 * 0.38).toString(16).padStart(2, '0')).join('')}`;
}

/** Each preset's 16-step ramp (Communication = brand blue; Teal, Sunset = pumpkin, Berry from the shared colours). */
export const BRAND_RAMPS = {
  communication: COMMUNICATION_RAMP,
  teal: presetRamp('teal'),
  sunset: presetRamp('pumpkin'),
  berry: presetRamp('berry'),
};

// Status colors (time-state family)
export const STATUS_COLORS = {
  darkOrange: {
    primary: '#da3b01',
    tint10: '#df5116',
    tint20: '#e36537',
    tint30: '#e9835e',
    tint40: '#efa083',
    tint50: '#f9dcd1',
    tint60: '#fdf2ee',
    shade10: '#c43401',
    shade20: '#a62d01',
    shade30: '#7a2101',
    shade40: '#4f1601',
  },
  marigold: {
    primary: '#eaa300',
    tint10: '#edad1c',
    tint20: '#f0b839',
    tint30: '#f3c453',
    tint40: '#f7cf70',
    tint50: '#fcefd0',
    tint60: '#fef9f0',
    shade10: '#ca8e00',
    shade20: '#ad7a00',
    shade30: '#805c00',
    shade40: '#533d00',
    shade50: '#251a00',
  },
  red: {
    primary: '#d13438',
    tint10: '#d7494c',
    tint20: '#dc5e62',
    tint30: '#e37d80',
    tint40: '#ea9d9f',
    tint50: '#f9e6e6',
    tint60: '#fdf8f8',
    shade10: '#b92d30',
    shade20: '#9f282b',
    shade30: '#751d1f',
    shade40: '#4c1113',
  },
  green: {
    primary: '#107c10',
    tint10: '#218c21',
    tint20: '#359b35',
    tint30: '#4fa94d',
    tint40: '#9fd89f',
    tint50: '#c9eac9',
    tint60: '#f1faf1',
    shade10: '#0e6c0e',
    shade20: '#0b5a0b',
    shade30: '#094509',
    shade40: '#052505',
  },
};

/**
 * Primary of every Fluent 2 shared colour (the full FLUENT_COLOR_KEYS palette),
 * used where a colour is a small mark, such as a select option's dot.
 */
export const FLUENT_PRIMARY = Object.fromEntries(
  Object.entries(SHARED_RAMPS).map(([key, ramp]) => [key, ramp.primary])
) as Record<FluentColorKey, string>;

/** Dark-mode dots that need a lighter step to read on dark chips (platinum.tint20). */
export const FLUENT_DOT_DARK: Partial<Record<FluentColorKey, string>> = {
  platinum: '#89989d',
};

/** A shared colour's name in words: `hotPink` → "Hot pink". */
export function colourName(key: FluentColorKey): string {
  const words = key.replace(/([A-Z])/g, ' $1').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
