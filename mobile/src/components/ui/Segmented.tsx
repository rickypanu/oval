import { Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';

import { colors, radius, shadow } from '../../theme';
import Icon, { type IconName } from './Icon';

/** Pill-shaped switch between a few options (2D/3D, camera modes, tabs inside a screen). */
export default function Segmented<T extends string>({ items, value, onChange, style, glass, stretch }: {
  items: { key: T; label: string; icon?: IconName; disabled?: boolean }[]; value: T; onChange: (k: T) => void; style?: ViewStyle; glass?: boolean;
  /** fill the width (options share it equally); otherwise as wide as the labels */
  stretch?: boolean;
}) {
  return (
    <View style={[styles.wrap, glass ? [styles.glass, shadow.md] : styles.solid, style]}>
      {items.map((it) => {
        const on = it.key === value;
        return (
          <Pressable key={it.key} onPress={() => onChange(it.key)} disabled={it.disabled} accessibilityRole="button" accessibilityState={{ selected: on }}
            style={[styles.item, stretch && styles.grow, on && styles.on, it.disabled && { opacity: 0.4 }]}>
            {it.icon && <Icon name={it.icon} size={15} color={on ? colors.white : colors.ink} />}
            <Text style={[styles.text, on && styles.textOn]} numberOfLines={1}>{it.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', borderRadius: radius.pill, padding: 3, alignSelf: 'flex-start' },
  glass: { backgroundColor: 'rgba(255,255,255,0.96)' },
  solid: { backgroundColor: colors.soft },
  item: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.pill, justifyContent: 'center' },
  grow: { flex: 1 },
  on: { backgroundColor: colors.navy },
  text: { fontSize: 13, fontWeight: '700', color: colors.ink },
  textOn: { color: colors.white },
});
