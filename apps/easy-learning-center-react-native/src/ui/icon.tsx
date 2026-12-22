import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { ComponentProps } from 'react';

export type IconName = ComponentProps<typeof MaterialIcons>['name'];

/** Icon source for React Native Paper. Labels carry the meaning. */
export const paperSettings = {
  icon: ({
    name,
    color,
    size,
  }: {
    name: unknown;
    color?: string;
    size: number;
  }) => (
    <MaterialIcons
      name={name as IconName}
      color={color}
      size={size}
      accessible={false}
      importantForAccessibility="no"
    />
  ),
};
