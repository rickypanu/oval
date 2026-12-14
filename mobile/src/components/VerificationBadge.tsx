import { StyleSheet, Text, View } from 'react-native';

import type { Verification } from '../lib/types';
import { colors, radius } from '../theme';
import Icon, { type IconName } from './ui/Icon';

const LOOK: Record<Verification['verdict'], { bg: string; fg: string; title: string; icon: IconName }> = {
  verified: { bg: colors.greenSoft, fg: '#166534', title: 'Verified run', icon: 'shield-checkmark' },
  gps_only: { bg: colors.soft, fg: '#2a4365', title: 'GPS only', icon: 'navigate-circle-outline' },
  flagged: { bg: colors.redSoft, fg: '#822727', title: 'Not counted', icon: 'alert-circle' },
};

/** Shows the anti-cheat verdict and, unless it's a clean verified run, the reasons. */
export default function VerificationBadge({ v, reviewed }: { v?: Verification; reviewed?: 'clear' | 'confirm' }) {
  if (!v) return null;
  const look = LOOK[v.verdict];
  return (
    <View style={[styles.box, { backgroundColor: look.bg }]}>
      <View style={styles.row}>
        <Icon name={look.icon} size={19} color={look.fg} />
        <Text style={[styles.title, { color: look.fg }]}>{look.title}</Text>
        <View style={[styles.trust, { borderColor: `${look.fg}33` }]}>
          <Text style={[styles.trustText, { color: look.fg }]}>Trust {v.trust}/100</Text>
        </View>
      </View>
      {v.avg_cadence_spm != null && (
        <Text style={[styles.line, { color: look.fg }]}>Average cadence {v.avg_cadence_spm} steps/min</Text>
      )}
      {v.reasons.map((r) => (
        <Text key={r} style={[styles.line, { color: look.fg }]}>• {r}</Text>
      ))}
      {reviewed === 'clear' && <Text style={[styles.line, { color: look.fg }]}>Reviewed by an admin and restored to the leaderboards.</Text>}
      {v.verdict === 'gps_only' && !reviewed && (
        <Text style={[styles.hint, { color: look.fg }]}>Keep Ovalo open during your run to get the verified badge on the leaderboards.</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: radius.md, padding: 12, marginTop: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  title: { fontSize: 15, fontWeight: '800' },
  trust: { marginLeft: 'auto', borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  trustText: { fontWeight: '700', fontSize: 12 },
  line: { marginTop: 4, fontSize: 13, lineHeight: 18 },
  hint: { marginTop: 6, fontSize: 12.5, opacity: 0.9 },
});
