import {
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { Icon, Modal, Portal, Text, useTheme } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Child } from '../data/models';
import { useStrings } from '../l10n/context';
import type { Translate } from '../l10n/strings';
import { useBrandTheme } from './theme';

export const childName = (t: Translate, child: Child) =>
  child.name ?? `${t('child')} ${child.id.slice(0, 4)}`;

/** The bar under the app bar: the selected child, and a way to pick another. */
export function ChildSwitcher(props: { child: Child; onPress?: () => void }) {
  const { t } = useStrings();
  const { colors } = useBrandTheme();
  const { child, onPress } = props;
  const { left, right } = useSafeAreaInsets();
  const name = childName(t, child);
  return (
    <Pressable
      testID="childSwitcher"
      disabled={!onPress}
      onPress={onPress}
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={`${t(onPress ? 'switchChild' : 'child')}, ${name}`}
      android_ripple={{ color: colors.outlineVariant }}
      style={[
        styles.switcher,
        {
          backgroundColor: colors.hero,
          paddingLeft: left + 16,
          paddingRight: right + 16,
        },
      ]}
    >
      <Text
        variant="titleMedium"
        numberOfLines={1}
        style={[styles.name, { color: colors.onHero }]}
      >
        {name}
      </Text>
      {onPress ? (
        <Icon source="unfold-more" size={24} color={colors.onHero} />
      ) : null}
    </Pressable>
  );
}

export function ChildPicker(props: {
  visible: boolean;
  items: Child[];
  selectedId: string | null;
  onPick: (childId: string) => void;
  onDismiss: () => void;
}) {
  const { t } = useStrings();
  const { colors } = useTheme();
  const { bottom, left, right } = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  return (
    <Portal>
      <Modal
        visible={props.visible}
        onDismiss={props.onDismiss}
        overlayAccessibilityLabel={t('close')}
        style={styles.modal}
        contentContainerStyle={styles.surface}
      >
        {/* Paper splits a surface's own style over two layers on iOS, which
            squeezes a scrolling child, so the sheet is a view of its own. */}
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.elevation.level1,
              maxHeight: height * 0.6,
              paddingBottom: bottom + 8,
              paddingLeft: left,
              paddingRight: right,
            },
          ]}
        >
          <View style={[styles.handle, { backgroundColor: colors.outline }]} />
          <Text variant="titleMedium" style={styles.title}>
            {t('switchChild')}
          </Text>
          <ScrollView style={styles.options}>
            {props.items.map((child) => {
              const selected = child.id === props.selectedId;
              const color = selected ? colors.primary : colors.onSurface;
              return (
                <Pressable
                  key={child.id}
                  testID={`child-${child.id}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  android_ripple={{ color: colors.outlineVariant }}
                  onPress={() => props.onPick(child.id)}
                  style={styles.option}
                >
                  <Icon source="person-outline" size={24} color={color} />
                  <Text variant="bodyLarge" style={[styles.name, { color }]}>
                    {childName(t, child)}
                  </Text>
                  {selected ? (
                    <Icon source="check" size={24} color={color} />
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </Modal>
    </Portal>
  );
}

const styles = StyleSheet.create({
  switcher: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
  },
  name: { flex: 1 },
  modal: { justifyContent: 'flex-end', marginBottom: 0 },
  surface: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 640,
    backgroundColor: 'transparent',
    boxShadow: 'none',
  },
  sheet: { borderTopLeftRadius: 12, borderTopRightRadius: 12 },
  handle: {
    alignSelf: 'center',
    width: 32,
    height: 4,
    marginVertical: 16,
    borderRadius: 2,
  },
  title: { paddingHorizontal: 24, paddingBottom: 8 },
  options: { flexGrow: 0, flexShrink: 1 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    minHeight: 56,
    paddingHorizontal: 24,
  },
});
