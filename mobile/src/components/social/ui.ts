import { StyleSheet } from 'react-native';

import { colors, shadow } from '../../theme';

export const C = {
  navy: colors.navy, ink: colors.ink, orange: colors.orange, text: colors.text, muted: colors.muted,
  line: colors.line, soft: colors.soft, bg: colors.bg, green: colors.green, red: colors.red, blue: colors.blue,
};

export const REACTIONS = [
  { type: 'like', emoji: '❤️' },
  { type: 'fire', emoji: '🔥' },
  { type: 'strong', emoji: '💪' },
  { type: 'clap', emoji: '👏' },
] as const;

export const REPORT_REASONS = [
  { reason: 'spam', label: 'Spam' },
  { reason: 'harassment', label: 'Harassment or bullying' },
  { reason: 'inappropriate', label: 'Inappropriate content' },
  { reason: 'fake', label: 'Fake run or cheating' },
  { reason: 'other', label: 'Something else' },
] as const;

export const ui = StyleSheet.create({
  h1: { fontSize: 22, fontWeight: '800', color: C.ink },
  h2: { fontSize: 17, fontWeight: '800', color: C.ink },
  muted: { color: C.muted },
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 14, marginBottom: 10, ...shadow.sm },
  btn: { backgroundColor: C.orange, borderRadius: 14, paddingVertical: 13, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6 },
  btnText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  btnGhost: { borderRadius: 14, paddingVertical: 12, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6, borderWidth: 1.5, borderColor: C.line, backgroundColor: '#fff' },
  btnGhostText: { color: C.ink, fontWeight: '700', fontSize: 15 },
  input: { backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11, fontSize: 15, color: C.text },
  chip: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 999, backgroundColor: C.soft },
  chipOn: { backgroundColor: C.navy },
  chipText: { color: C.ink, fontWeight: '600' },
  chipTextOn: { color: '#fff' },
  error: { color: C.red, marginTop: 8 },
  row: { flexDirection: 'row', alignItems: 'center' },
});
