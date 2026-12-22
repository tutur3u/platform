import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Icon, Modal, Portal, Text, useTheme } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Child } from '../data/models';
import { useStrings } from '../l10n/context';
import type { Translate } from '../l10n/strings';

const childName = (t: Translate, child: Child) =>
  child.name ?? `${t('child')} ${child.id.slice(0, 4)}`;

/** The selected child, tappable only when there is another to pick. */
export function ChildSwitcher(props: { child: Child; onPress?: () => void }) {
  const { t } = useStrings();
  const { colors } = useTheme();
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
          backgroundColor: colors.secondaryContainer,
          marginLeft: left + 16,
          marginRight: right + 16,
        },
      ]}
    >
      <Icon source="person-outline" size={24} color={colors.onSurface} />
      <Text numberOfLines={1} style={styles.name}>
        {name}
      </Text>
      {onPress ? (
        <Icon source="unfold-more" size={24} color={colors.onSurface} />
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
  return (
    <Portal>
      <Modal
        visible={props.visible}
        onDismiss={props.onDismiss}
        overlayAccessibilityLabel={t('close')}
        style={styles.modal}
        contentContainerStyle={[
          styles.sheet,
          {
            backgroundColor: colors.elevation.level1,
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
    marginBottom: 8,
    paddingLeft: 16,
    paddingRight: 12,
    borderRadius: 24,
    overflow: 'hidden',
  },
  name: { flex: 1 },
  modal: { justifyContent: 'flex-end', marginBottom: 0 },
  sheet: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 640,
    maxHeight: '60%',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
  },
  handle: {
    alignSelf: 'center',
    width: 32,
    height: 4,
    marginVertical: 16,
    borderRadius: 2,
  },
  title: { paddingHorizontal: 24, paddingBottom: 8 },
  options: { flexGrow: 0 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    minHeight: 56,
    paddingHorizontal: 24,
  },
});
