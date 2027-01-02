import React from 'react';
import { View } from 'react-native';
import Svg, { G, Path } from 'react-native-svg';
import { type ColorMode, useTheme } from '../../../ui';

type Tile = readonly [fill: string, line: string];

/** The scale of Tuturuuu Desktop, from very low to very good. */
const TILES: Record<ColorMode, readonly Tile[]> = {
  light: [
    ['#a53911', '#ffffff'],
    ['#cc9764', '#09090b'],
    ['#ffea6c', '#09090b'],
    ['#0fe3c4', '#09090b'],
    ['#016db0', '#ffffff'],
  ],
  dark: [
    ['#9c3002', '#ffffff'],
    ['#be6d00', '#09090b'],
    ['#f3d20e', '#09090b'],
    ['#09c2b9', '#09090b'],
    ['#067bb2', '#ffffff'],
  ],
};

const DOTS = 'M8.7 9.5v.1M15.3 9.5v.1';
/** Each mood has another mouth, so the colour is never all that tells. */
const FACES: readonly {
  readonly lines: string;
  readonly eyes?: string;
  readonly smile?: string;
}[] = [
  {
    lines:
      'M7.2 8.9l2.7-1.5M16.8 8.9l-2.7-1.5M7.5 17.2c1-2.3 2.6-3.4 4.5-3.4s3.5 1.1 4.5 3.4',
    eyes: 'M8.7 11v.1M15.3 11v.1',
  },
  { lines: 'M8.3 16.3c1-1.1 2.2-1.6 3.7-1.6s2.7.5 3.7 1.6', eyes: DOTS },
  { lines: 'M8.3 15.5h7.4', eyes: DOTS },
  { lines: 'M7.8 14c1 1.7 2.4 2.5 4.2 2.5s3.2-.8 4.2-2.5', eyes: DOTS },
  {
    lines:
      'M7.3 9.7c.4-1 .9-1.4 1.5-1.4s1.1.4 1.5 1.4M13.7 9.7c.4-1 .9-1.4 1.5-1.4s1.1.4 1.5 1.4',
    smile: 'M7 13.3h10c-.4 3-2.3 4.7-5 4.7s-4.6-1.7-5-4.7z',
  },
];

/** A mood as a coloured face. What it means is said next to it. */
export function MoodFace({
  mood,
  size,
}: {
  readonly mood: number;
  readonly size: number;
}) {
  const theme = useTheme();
  const index = Math.min(5, Math.max(1, Math.round(mood))) - 1;
  const face = FACES[index];
  const [fill, line] = TILES[theme.mode][index] ?? ['', ''];
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.27,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: fill,
      }}
    >
      <Svg width={size * 0.75} height={size * 0.75} viewBox="4 4.8 16 16">
        <G
          fill="none"
          stroke={line}
          strokeWidth={1.7}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <Path d={face?.lines} />
          {face?.eyes ? <Path d={face.eyes} strokeWidth={2.6} /> : null}
          {face?.smile ? <Path d={face.smile} fill={line} /> : null}
        </G>
      </Svg>
    </View>
  );
}
