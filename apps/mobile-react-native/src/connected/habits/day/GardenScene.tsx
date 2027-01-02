import type { Unlock } from '@tuturuuu/habits-core';
import { unlocks } from '@tuturuuu/habits-core';
import React, { type ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';
import { formatMessage, getMessages, type Locale } from '../../../l10n';
import { type SorbetHueName, type Theme, useTheme } from '../../../ui';
import type { GardenState } from './dayModel';
import { gardenPart } from './gardenWords';
import { visualOf } from './visuals';

const HEIGHTS = [0, 10, 24, 38, 50, 62] as const;
const BLOOMS = [0, 0, 0, 0.55, 0.85, 1.15] as const;
const COLORS = ['blue', 'orange', 'pink', 'purple', 'teal', 'red'] as const;
const LIFTS = [0, 9, 3, 12, 5, 8] as const;

/** A habit without a colour of its own gets one of the garden. */
const bloomOf = (hue: SorbetHueName, index: number): SorbetHueName =>
  hue === 'gray' ? (COLORS[index % COLORS.length] ?? 'blue') : hue;

/** From a seed to full bloom. */
function Flower({
  stage,
  today,
  color,
  theme,
}: {
  readonly stage: number;
  /** Its goal was reached on the day of the page. */
  readonly today: boolean;
  readonly color: string;
  readonly theme: Theme;
}) {
  const height = HEIGHTS[stage] ?? 0;
  const bloom = BLOOMS[stage] ?? 0;
  const green = theme.hues.green.fill;
  const yellow = theme.hues.yellow.fill;
  const petals = stage === 3 ? [-24, 0, 24] : [0, 60, 120, 180, 240, 300];
  return (
    <>
      <Ellipse rx={13} ry={3.5} fill={green} opacity={0.3} />
      {stage === 0 ? (
        <Circle cy={-2} r={2.5} fill={theme.colors.mutedForeground} />
      ) : (
        <G fill={green}>
          <Path
            d={`M0 0Q-3 ${-height / 2} 0 ${-height}`}
            fill="none"
            stroke={green}
            strokeWidth={3}
            strokeLinecap="round"
          />
          <Path d={`M0 ${-height * 0.35}q-13 1-14-10 12-1 14 10`} />
          {stage > 1 ? (
            <Path d={`M0 ${-height * 0.5}q0-12 13-13-1 12-13 13`} />
          ) : null}
          {stage > 3 ? (
            <Path d={`M0 ${-height * 0.7}q-9 0-10-8 9 0 10 8`} />
          ) : null}
        </G>
      )}
      {bloom > 0 ? (
        <G transform={`translate(0 ${-height}) scale(${bloom})`}>
          {petals.map((angle) => (
            <Ellipse
              key={angle}
              transform={`rotate(${angle})`}
              cy={-9}
              rx={6}
              ry={9}
              fill={color}
            />
          ))}
          {stage > 3 ? <Circle r={5.5} fill={yellow} /> : null}
        </G>
      ) : null}
      {today && stage > 0 ? (
        <Path
          d={`M-17 ${-height - 8}v-7M-20.5 ${-height - 11.5}h7M17 ${-height - 16}v-5M14.5 ${-height - 18.5}h5`}
          stroke={yellow}
          strokeWidth={2}
          strokeLinecap="round"
        />
      ) : null}
    </>
  );
}

/** Each part stands where the plants leave room for it. */
function part(id: Unlock, { hues, colors }: Theme): ReactNode {
  const line = { fill: 'none', strokeLinecap: 'round' } as const;
  switch (id) {
    case 'path':
      return (
        <G fill={colors.mutedForeground} opacity={0.35}>
          <Ellipse cx={352} cy={172} rx={22} ry={5} />
          <Ellipse cx={372} cy={160} rx={17} ry={4} />
          <Ellipse cx={360} cy={149} rx={13} ry={3.5} />
          <Ellipse cx={374} cy={140} rx={10} ry={2.5} />
        </G>
      );
    case 'pond':
      return (
        <G>
          <Ellipse
            cx={596}
            cy={158}
            rx={70}
            ry={13}
            fill={hues.blue.fill}
            opacity={0.3}
          />
          <Path
            {...line}
            d="M560 156h26M598 162h34"
            stroke={hues.blue.fill}
            strokeWidth={2}
            opacity={0.6}
          />
        </G>
      );
    case 'tree':
      return (
        <G>
          <Path
            {...line}
            d="M92 142q4-28 0-52"
            stroke={hues.orange.fill}
            strokeWidth={9}
            opacity={0.7}
          />
          <G fill={hues.green.fill}>
            <Circle cx={92} cy={62} r={30} opacity={0.75} />
            <Circle cx={68} cy={78} r={20} opacity={0.75} />
            <Circle cx={117} cy={77} r={21} opacity={0.75} />
          </G>
        </G>
      );
    case 'bird':
      return (
        <G>
          <Path
            d="M112 44q-2-13 11-14 9 0 10 8l5 2-5 2q-1 9-12 9l-14 5z"
            fill={hues.red.fill}
          />
          <Circle cx={126} cy={36} r={1.5} fill={colors.background} />
        </G>
      );
    case 'bench':
      return (
        <Path
          {...line}
          d="M486 118h54M486 127h54M482 139h62M490 139v14M536 139v14"
          stroke={hues.orange.fill}
          strokeWidth={4}
          opacity={0.85}
        />
      );
    case 'butterflies':
      return (
        <G>
          <Path
            fill={hues.pink.fill}
            d="M232 52q-13-14-13 1 0 8 13 3 13 5 13-3 0-15-13-1"
          />
          <Path
            fill={hues.purple.fill}
            d="M452 38q-10-11-10 1 0 6 10 2 10 4 10-2 0-12-10-1"
          />
        </G>
      );
    case 'lanterns':
      return (
        <G>
          <Path
            {...line}
            d="M170 20q180 44 380 0"
            stroke={colors.mutedForeground}
            strokeWidth={1.5}
          />
          <G fill={hues.yellow.fill}>
            <Circle cx={240} cy={38} r={6} />
            <Circle cx={310} cy={46} r={6} />
            <Circle cx={400} cy={46} r={6} />
            <Circle cx={475} cy={38} r={6} />
          </G>
        </G>
      );
  }
}

/** A still picture of the garden, with one plant for each habit. */
export function GardenScene({
  garden,
  height,
  locale,
}: {
  readonly garden: GardenState;
  readonly height: number;
  readonly locale: Locale;
}) {
  const theme = useTheme();
  const { plants, level } = garden;
  const has = unlocks.filter((item) => item.level <= level);
  const { blue, yellow, green } = theme.hues;
  const gap = 460 / Math.max(1, plants.length);
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={[
        formatMessage(getMessages(locale).gardenScene, {
          plants: plants.length,
          blooming: plants.filter(({ stage }) => stage > 3).length,
        }),
        ...has.map(({ id }) => gardenPart(id, locale)),
      ].join('. ')}
    >
      <Svg
        width="100%"
        height={height}
        viewBox="-180 0 1080 180"
        preserveAspectRatio="xMidYMax slice"
      >
        <Rect
          x={-180}
          width={1080}
          height={180}
          fill={blue.fill}
          opacity={0.07}
        />
        <Circle cx={700} cy={36} r={16} fill={yellow.fill} opacity={0.45} />
        <G fill={green.fill}>
          <Path
            opacity={0.12}
            d="M-180 112Q-60 136 60 112T300 116 720 100Q820 92 900 112V180H-180Z"
          />
          <Path
            opacity={0.18}
            d="M-180 134Q-90 146 0 140Q190 120 380 138T720 130Q820 128 900 140V180H-180Z"
          />
        </G>
        {has.map(({ id }) => (
          <G key={id}>{part(id, theme)}</G>
        ))}
        {plants.map(({ habit, stage }, index) => (
          <G
            key={habit.id}
            transform={`translate(${140 + gap / 2 + index * gap} ${160 - (LIFTS[index % LIFTS.length] ?? 0)})`}
          >
            <Flower
              stage={stage}
              today={habit.reached}
              color={
                theme.hues[bloomOf(visualOf(habit.tracker).hue, index)].fill
              }
              theme={theme}
            />
          </G>
        ))}
      </Svg>
    </View>
  );
}
