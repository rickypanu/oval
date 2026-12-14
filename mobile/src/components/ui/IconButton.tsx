import { Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';

import { colors, radius, shadow } from '../../theme';
import Icon, { type IconName } from './Icon';

/** Round floating button with an icon (map controls, toolbars). */
export default function IconButton({ icon, onPress, label, active, dark, size = 44, badge, style, disabled, testID }: {
  icon: IconName; onPress: () => void; label?: string; active?: boolean; dark?: boolean; size?: number; badge?: number;
  style?: ViewStyle; disabled?: boolean; testID?: string;
}) {
  const bg = active ? colors.orange : dark ? 'rgba(19,35,63,0.88)' : 'rgba(255,255,255,0.96)';
  const fg = active || dark ? colors.white : colors.ink;
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityLabel={label} accessibilityRole="button" testID={testID} hitSlop={6}
      style={({ pressed }) => [styles.btn, shadow.md, { width: size, height: size, borderRadius: size / 2, backgroundColor: bg },
        pressed && { transform: [{ scale: 0.94 }] }, disabled && { opacity: 0.45 }, style]}>
      <Icon name={icon} size={Math.round(size * 0.48)} color={fg} />
      {!!badge && (
        <View style={styles.badge}><Text style={styles.badgeText}>{badge > 99 ? '99+' : badge}</Text></View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: { alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: -3, right: -3, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: radius.pill,
    backgroundColor: colors.red, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.white },
  badgeText: { color: colors.white, fontSize: 10, fontWeight: '800' },
});
