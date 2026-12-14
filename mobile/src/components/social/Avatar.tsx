import { StyleSheet, Text, View } from 'react-native';

import type { UserCard } from '../../lib/types';

export default function Avatar({ user, size = 36, ring }: { user: UserCard | null | undefined; size?: number; ring?: 'live' | 'new' | 'seen' }) {
  const initials = (user?.name ?? '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const inner = (
    <View style={[styles.circle, { width: size, height: size, borderRadius: size / 2, backgroundColor: user?.avatar_color ?? '#a0aec0' }]}>
      <Text style={[styles.text, { fontSize: size * 0.38 }]}>{initials}</Text>
    </View>
  );
  if (!ring) return inner;
  const color = ring === 'live' ? '#e53e3e' : ring === 'new' ? '#FF5B2E' : '#cbd5e0';
  return (
    <View style={[styles.ring, { borderColor: color, borderRadius: (size + 10) / 2, padding: 2 }]}>
      {inner}
      {ring === 'live' && <View style={styles.liveTag}><Text style={styles.liveText}>LIVE</Text></View>}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: 'center', justifyContent: 'center' },
  text: { color: '#fff', fontWeight: '800' },
  ring: { borderWidth: 3 },
  liveTag: { position: 'absolute', bottom: -6, alignSelf: 'center', backgroundColor: '#e53e3e', borderRadius: 4, paddingHorizontal: 5, borderWidth: 2, borderColor: '#fff' },
  liveText: { color: '#fff', fontSize: 9, fontWeight: '900' },
});
