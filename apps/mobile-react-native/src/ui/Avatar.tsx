import React, { useContext, useEffect, useState } from 'react';
import {
  Image,
  StyleSheet,
  View,
  type ImageStyle,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { ownPictureUrl, PictureHosts } from './pictureHosts';
import { Text } from './Text';
import { type SorbetHueName, useTheme } from './theme';

export interface AvatarProps {
  name: string;
  /** Shown only from one of the `PictureHosts`; otherwise initials are. */
  uri?: string | null;
  /** Optional precomputed initials from domain logic. */
  initials?: string;
  size?: number;
  tone?: SorbetHueName;
  style?: StyleProp<ViewStyle>;
  imageStyle?: StyleProp<ImageStyle>;
  testID?: string;
}

function firstGrapheme(word: string): string {
  const normalized = word.normalize('NFC');
  if (
    typeof Intl !== 'undefined' &&
    typeof (Intl as unknown as { Segmenter?: unknown }).Segmenter === 'function'
  ) {
    type SegmenterCtor = new (
      locale?: string,
      options?: { granularity: 'grapheme' }
    ) => { segment(input: string): Iterable<{ segment: string }> };
    const Segmenter = (Intl as unknown as { Segmenter: SegmenterCtor })
      .Segmenter;
    const iterator = new Segmenter(undefined, { granularity: 'grapheme' })
      .segment(normalized)
      [Symbol.iterator]();
    const first = iterator.next();
    if (!first.done && first.value.segment) {
      return first.value.segment;
    }
  }
  return Array.from(normalized)[0] ?? '';
}

export function initialsFrom(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean).slice(0, 2);
  if (parts.length === 0) return '?';
  return parts
    .map((part) => firstGrapheme(part))
    .join('')
    .toUpperCase();
}

export function Avatar({
  name,
  uri,
  initials,
  size = 36,
  tone = 'blue',
  style,
  imageStyle,
  testID,
}: AvatarProps) {
  const theme = useTheme();
  const hue = theme.hues[tone];
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [uri]);

  const picture = ownPictureUrl(uri, useContext(PictureHosts));
  if (picture !== null && !imageFailed) {
    return (
      <View
        testID={testID}
        accessible
        accessibilityRole="image"
        accessibilityLabel={name}
        style={[
          styles.frame,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: theme.colors.surfaceSunken,
          },
          style,
        ]}
      >
        <Image
          testID={testID ? `${testID}-image` : undefined}
          source={{ uri: picture }}
          onError={() => setImageFailed(true)}
          style={[styles.image, imageStyle]}
        />
      </View>
    );
  }

  const labelInitials =
    initials && initials.trim().length > 0
      ? initials.trim().toUpperCase()
      : initialsFrom(name);

  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="image"
      accessibilityLabel={name}
      style={[
        styles.fallback,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: hue.fill,
        },
        style,
      ]}
    >
      <Text
        variant="ui-sm"
        style={{
          color: hue.ink,
          fontSize: Math.max(11, Math.round(size * 0.38)),
          lineHeight: Math.max(14, Math.round(size * 0.46)),
        }}
      >
        {labelInitials}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    overflow: 'hidden',
  },
  image: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  fallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
