import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radius, shadow } from '../../theme';
import Icon, { type IconName } from './Icon';

/** A settings-style group: white card, rows separated by hairlines. */
export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <View style={{ marginTop: 22 }}>
      {!!title && <Text style={styles.groupTitle}>{title}</Text>}
      <View style={[styles.group, shadow.sm]}>{children}</View>
    </View>
  );
}

/** One row: tinted icon, title, optional subtitle, and a chevron or something on the right (a switch). */
export default function Row({ icon, tint = colors.navy, title, subtitle, onPress, right, danger, last }: {
  icon: IconName; tint?: string; title: string; subtitle?: string; onPress?: () => void; right?: ReactNode; danger?: boolean; last?: boolean;
}) {
  const body = (
    <View style={[styles.row, !last && styles.divider]}>
      <View style={[styles.icon, { backgroundColor: `${danger ? colors.red : tint}14` }]}>
        <Icon name={icon} size={19} color={danger ? colors.red : tint} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.title, danger && { color: colors.red }]}>{title}</Text>
        {!!subtitle && <Text style={styles.sub}>{subtitle}</Text>}
      </View>
      {right ?? (onPress ? <Icon name="chevron-forward" size={18} color={colors.faint} /> : null)}
    </View>
  );
  return onPress ? <Pressable onPress={onPress} android_ripple={{ color: colors.soft }}>{body}</Pressable> : body;
}

const styles = StyleSheet.create({
  groupTitle: { fontSize: 12, fontWeight: '800', color: colors.muted, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 8, marginLeft: 4 },
  group: { backgroundColor: colors.card, borderRadius: radius.lg, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 13, marginLeft: 0 },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  icon: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, fontWeight: '600', color: colors.ink },
  sub: { fontSize: 12.5, color: colors.muted, marginTop: 2, lineHeight: 17 },
});
