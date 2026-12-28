/**
 * The ready themes, as Design worked them out. A colour is only ever one of
 * these or made by `derive`, so no page and no file can bring its own.
 */
export const COLOUR_NAMES = [
  'ground',
  'surface',
  'card',
  'soft',
  'ink',
  'muted',
  'hairline',
  'accent',
  'accentInk',
  'ring',
  'field',
] as const;
export type Colours = Record<(typeof COLOUR_NAMES)[number], string>;

/** The bar and the column beside it in a colourful theme, from top to bottom. */
export type Side = {
  stops: readonly [string, string, string];
  ink: string;
  muted: string;
};

export const CORNERS = ['straight', 'slight', 'round'] as const;
export type Corners = (typeof CORNERS)[number];
/** Shipped with the app, or part of the system. All of them write Vietnamese. */
export const FONTS = ['nunito', 'inter', 'system', 'serif'] as const;
export type Font = (typeof FONTS)[number];

/** Everything a theme decides, for one of the two modes. */
export type Drawn = {
  colours: Colours;
  side?: Side;
  corners: Corners;
  font: Font;
};

type Ready = {
  group: 'soft' | 'colourful' | 'classic';
  corners?: Corners;
  font?: Font;
  /** In the order of the names above. */
  light: string;
  dark: string;
  side?: { light: Side; dark: Side };
};

const ready = <Id extends string>(themes: Record<Id, Ready>) => themes;
const READY = ready({
  sorbet: {
    group: 'soft',
    light:
      '#fff1ee #fffbfa #ffffff #ffe9e4 #26212b #6b6170 #f0e1dd #26212b #fffbfa #2a55a8 #9b8984',
    dark: '#1d1a22 #18151c #211d26 #2f2935 #f6eff4 #b3a8b5 #3a3241 #f6eff4 #18151c #b5cdff #706578',
  },
  matcha: {
    group: 'soft',
    light:
      '#eef5ea #f9fcf7 #ffffff #e1f0dc #1d2a1f #566457 #dce8d6 #2f6b3a #ffffff #2f6b3a #7f9177',
    dark: '#141b16 #111712 #1a221c #24362a #eaf3e6 #a5b5a2 #2c3a2e #8fd69a #0f1a12 #8fd69a #5b6f5f',
  },
  blueberry: {
    group: 'soft',
    light:
      '#edf1fb #f8faff #ffffff #e2e9fb #1b2233 #565f75 #dbe2f2 #2f55c4 #ffffff #2f55c4 #7e8aa4',
    dark: '#12151f #0f121b #181c28 #222b45 #e8edfb #a3abc2 #2a3042 #9db6ff #0f1424 #9db6ff #5d6781',
  },
  mango: {
    group: 'soft',
    light:
      '#fdf2e3 #fffaf3 #ffffff #fde6c8 #2b2117 #6b5a47 #f0e0c8 #9a4a00 #ffffff #9a4a00 #9f8866',
    dark: '#1c1610 #18130d #221b13 #3a2a17 #fbefe0 #c2ad94 #3a2e20 #ffb866 #241605 #ffb866 #78644f',
  },
  lavender: {
    group: 'soft',
    light:
      '#f3effc #fbf9ff #ffffff #ece4fd #251f33 #625a75 #e5def5 #6236b0 #ffffff #6236b0 #9185a8',
    dark: '#18141f #15111c #1f1a28 #2e2442 #f1ecfb #b2a8c4 #332b42 #c9b2ff #1b1229 #c9b2ff #6d6282',
  },
  lagoon: {
    group: 'soft',
    light:
      '#e9f5f3 #f7fcfb #ffffff #d7f0eb #16292a #4f6466 #d4e9e5 #12675e #ffffff #12675e #71938d',
    dark: '#101b1b #0d1717 #152222 #1b3634 #e4f4f1 #9bb8b3 #253837 #7fdccd #082220 #7fdccd #55706e',
  },
  rose: {
    group: 'soft',
    light:
      '#fcecf2 #fff8fb #ffffff #fde0ed #2d1b24 #6d5562 #f2dbe5 #a2286a #ffffff #a2286a #9f8190',
    dark: '#1e141a #1a1116 #241820 #3b2030 #fbe9f1 #c4a6b5 #3c2934 #ffa8cf #2a0f1c #ffa8cf #7a5f6e',
  },
  lemon: {
    group: 'soft',
    light:
      '#faf5d8 #fefcf2 #ffffff #f5eec8 #262317 #6c695b #eae5c8 #262317 #ffffff #2a55a8 #8c8a7b',
    dark: '#1f1c0d #18160a #222015 #312d19 #f2f0e7 #aeab9c #3c371d #f2f0e7 #1b1605 #b5cdff #787566',
  },
  paper: {
    group: 'soft',
    corners: 'slight',
    font: 'serif',
    light:
      '#faf3e5 #fefbf6 #ffffff #f5ecda #282217 #6f685b #eae3d6 #282217 #ffffff #2a55a8 #8f887b',
    dark: '#201b12 #19150e #241f15 #322c20 #f4f0e8 #b1aa9c #3d3627 #f4f0e8 #201307 #b5cdff #7a7467',
  },
  graphite: {
    group: 'soft',
    light:
      '#f1f1f2 #fafafa #ffffff #ececee #1c1c1f #5b5b63 #e2e2e5 #1c1c1f #fafafa #3b5bdb #8a8a90',
    dark: '#161618 #121214 #1c1c1f #26262a #ededef #a5a5ad #2e2e33 #ededef #121214 #8fa8ff #676770',
  },
  midnight: {
    group: 'soft',
    light:
      '#eceefb #f7f8ff #ffffff #e3e3fc #191b33 #575a78 #dcdff3 #4338ca #ffffff #4338ca #8487a6',
    dark: '#0b0d1a #080a15 #11142a #1d2250 #e7e9ff #a2a6cc #22264a #a5b0ff #0c0f2b #a5b0ff #5b6193',
  },
  'high-contrast': {
    group: 'soft',
    light:
      '#ffffff #ffffff #ffffff #e6eeff #000000 #333333 #1a1a1a #0b3d91 #ffffff #0b3d91 #000000',
    dark: '#000000 #000000 #0a0a0a #10203d #ffffff #d6d6d6 #f0f0f0 #9ec5ff #000000 #9ec5ff #ffffff',
  },
  sunset: {
    group: 'colourful',
    light:
      '#fff0e9 #fffaf8 #ffffff #ffe3ea #2c201a #74655e #f2e0d7 #c02e6c #ffffff #c02e6c #95857e',
    dark: '#241913 #1c130f #281d18 #47242f #f7eee9 #b7a79f #453228 #ff9bbb #211015 #ff9bbb #807169',
    side: {
      light: {
        stops: ['#ffe3c9', '#ffd2d6', '#ecd5fb'],
        ink: '#26182c',
        muted: '#5e4965',
      },
      dark: {
        stops: ['#4a2413', '#4b1638', '#2c1a4f'],
        ink: '#f6effd',
        muted: '#cfc4e4',
      },
    },
  },
  aurora: {
    group: 'colourful',
    light:
      '#e8f8f4 #f7fdfb #ffffff #d9f0f5 #192623 #5e6d69 #d9e8e4 #0b6f7d #ffffff #0b6f7d #7e8d89',
    dark: '#141e1c #0f1816 #172320 #17363b #e9f2f0 #9fafab #293b37 #7acddc #031a1e #7acddc #697874',
    side: {
      light: {
        stops: ['#d3f7dd', '#cdf0f5', '#dcdcfd'],
        ink: '#26182c',
        muted: '#5f4a66',
      },
      dark: {
        stops: ['#0c3a2c', '#0d3444', '#26235a'],
        ink: '#f6effd',
        muted: '#cfc4e4',
      },
    },
  },
  'night-sky': {
    group: 'colourful',
    light:
      '#f5f1ff #fcfbff #ffffff #ece8ff #24212c #6b6674 #e6e1f2 #6a3cbf #ffffff #6a3cbf #8b8695',
    dark: '#1d1a25 #17141d #211e28 #322a49 #f1eef7 #ada8b7 #393346 #c2b0ff #171322 #c2b0ff #767280',
    side: {
      light: {
        stops: ['#14123a', '#2b1c70', '#5a35a6'],
        ink: '#f6effd',
        muted: '#e4d9f9',
      },
      dark: {
        stops: ['#0b0a22', '#1d1450', '#40247d'],
        ink: '#f6effd',
        muted: '#cfc4e4',
      },
    },
  },
  tuturuuu: {
    group: 'classic',
    corners: 'slight',
    font: 'inter',
    light:
      '#f6f7f9 #ffffff #ffffff #e9f0fd #09090b #5b5f68 #e3e5ea #1f5fc9 #ffffff #4180e9 #898e99',
    dark: '#111114 #09090b #141519 #26292f #ffffff #a6a9b1 #26292f #7eabf5 #09090b #4180e9 #686d78',
  },
  growth: {
    group: 'classic',
    corners: 'slight',
    font: 'inter',
    light:
      '#f6f7f9 #ffffff #ffffff #e8f7e6 #09090b #5b5f68 #e3e5ea #247a1b #ffffff #2f9626 #898e99',
    dark: '#111114 #09090b #141519 #26292f #ffffff #a6a9b1 #26292f #5fd455 #09090b #2f9626 #686d78',
  },
  energy: {
    group: 'classic',
    corners: 'slight',
    font: 'inter',
    light:
      '#f6f7f9 #ffffff #ffffff #fff0e0 #09090b #5b5f68 #e3e5ea #a34e00 #ffffff #c85f00 #898e99',
    dark: '#111114 #09090b #141519 #26292f #ffffff #a6a9b1 #26292f #ff9a3d #09090b #c85f00 #686d78',
  },
  impact: {
    group: 'classic',
    corners: 'slight',
    font: 'inter',
    light:
      '#f6f7f9 #ffffff #ffffff #fdeaea #09090b #5b5f68 #e3e5ea #c22f2f #ffffff #e94646 #898e99',
    dark: '#111114 #09090b #141519 #26292f #ffffff #a6a9b1 #26292f #ff8080 #09090b #e94646 #686d78',
  },
  mono: {
    group: 'classic',
    corners: 'slight',
    font: 'inter',
    light:
      '#f6f7f9 #ffffff #ffffff #ececef #09090b #5b5f68 #e3e5ea #09090b #ffffff #6c717c #898e99',
    dark: '#111114 #09090b #141519 #26292f #ffffff #a6a9b1 #26292f #ffffff #09090b #6d727d #686d78',
  },
});

export type ReadyId = keyof typeof READY;
/** In the order in which they are shown. */
export const READY_IDS = Object.keys(READY) as ReadyId[];
export const isReadyId = (value: unknown): value is ReadyId =>
  typeof value === 'string' && Object.hasOwn(READY, value);
export const groupOfTheme = (id: ReadyId) => READY[id].group;

export function drawnReady(id: ReadyId, dark: boolean): Drawn {
  const theme = READY[id];
  const values = theme[dark ? 'dark' : 'light'].split(' ');
  const colours = Object.fromEntries(
    COLOUR_NAMES.map((name, at) => [name, values[at] ?? ''])
  ) as Colours;
  return {
    colours,
    ...(theme.side && { side: theme.side[dark ? 'dark' : 'light'] }),
    corners: theme.corners ?? 'round',
    font: theme.font ?? 'nunito',
  };
}
