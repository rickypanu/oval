import { StyleSheet, Text, View } from 'react-native';

import type { Verification } from '../lib/types';

const LOOK = {
  verified: { bg: '#e6f6ec', fg: '#22543d', title: 'Verified run', icon: '✓' },
  gps_only: { bg: '#eef2f7', fg: '#2a4365', title: 'GPS only', icon: '◌' },
  flagged: { bg: '#fdecea', fg: '#822727', title: 'Not counted', icon: '!' },
} as const;

/** Shows the anti-cheat verdict and, unless it's a clean verified run, the reasons. */
export default function VerificationBadge({ v, reviewed }: { v?: Verification; reviewed?: 'clear' | 'confirm' }) {
  if (!v) return null;
  const look = LOOK[v.verdict];
  return (
    <View style={[styles.box, { backgroundColor: look.bg }]}>
      <View style={styles.row}>
        <Text style={[styles.icon, { color: look.fg }]}>{look.icon}</Text>
        <Text style={[styles.title, { color: look.fg }]}>{look.title}</Text>
        <Text style={[styles.trust, { color: look.fg }]}>Trust {v.trust}/100</Text>
      </View>
      {v.avg_cadence_spm != null && (
        <Text style={[styles.line, { color: look.fg }]}>Average cadence {v.avg_cadence_spm} steps/min</Text>
      )}
      {v.reasons.map((r) => (
        <Text key={r} style={[styles.line, { color: look.fg }]}>• {r}</Text>
      ))}
      {reviewed === 'clear' && <Text style={[styles.line, { color: look.fg }]}>Reviewed by an admin and restored to the leaderboards.</Text>}
      {v.verdict === 'gps_only' && !reviewed && (
        <Text style={[styles.hint, { color: look.fg }]}>Keep Ovalo open during your run to get a verified ✓ on the leaderboards.</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: 12, padding: 12, marginTop: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  icon: { fontSize: 16, fontWeight: '900' },
  title: { fontSize: 15, fontWeight: '700' },
  trust: { marginLeft: 'auto', fontWeight: '600' },
  line: { marginTop: 4 },
  hint: { marginTop: 6, fontStyle: 'italic' },
});
