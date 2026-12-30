import {
  changedParts,
  type HabitContent,
  type HabitPart,
} from '../data/habits-api';
import type { HabitComposerConfig } from '../logic/habits/types';

/** The composer settings are several things a person can change on their own. */
export type HabitValue =
  | Exclude<HabitPart, 'composerConfig'>
  | `composerConfig.${keyof HabitComposerConfig}`;

type ConfigKey = keyof HabitComposerConfig;

const CONFIG = 'composerConfig.';

export const changedValues = (
  from: HabitContent,
  to: HabitContent
): HabitValue[] =>
  changedParts(from, to).flatMap((part): HabitValue[] =>
    part === 'composerConfig'
      ? (Object.keys(to.composerConfig) as ConfigKey[])
          .filter(
            (key) =>
              JSON.stringify(from.composerConfig[key]) !==
              JSON.stringify(to.composerConfig[key])
          )
          .map((key) => `${CONFIG}${key}` as const)
      : [part]
  );

/** `habit` with only `values` as `content` has them. */
export function withValues(
  habit: HabitContent,
  content: HabitContent,
  values: Iterable<HabitValue>
): HabitContent {
  const parts: Record<string, unknown> = {};
  const config: Record<string, unknown> = {};
  for (const value of values) {
    if (value.startsWith(CONFIG)) {
      const key = value.slice(CONFIG.length);
      config[key] = content.composerConfig[key as ConfigKey];
    } else {
      parts[value] = content[value as HabitPart];
    }
  }
  return {
    ...habit,
    ...parts,
    composerConfig: { ...habit.composerConfig, ...config },
  };
}
