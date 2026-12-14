import { StyleSheet } from 'react-native';

export const C = {
  navy: '#13233F', ink: '#1d3557', orange: '#FF5B2E', text: '#2d3748', muted: '#718096',
  line: '#e2e8f0', soft: '#edf2f7', bg: '#f7f8fb', green: '#2f855a', red: '#e53e3e', blue: '#2b6cb0',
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
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 14, marginBottom: 10 },
  btn: { backgroundColor: C.orange, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 18, alignItems: 'center' },
  btnText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  btnGhost: { borderRadius: 12, paddingVertical: 11, paddingHorizontal: 18, alignItems: 'center', borderWidth: 1, borderColor: C.ink },
  btnGhostText: { color: C.ink, fontWeight: '700', fontSize: 15 },
  input: { backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11, fontSize: 15, color: C.text },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: C.soft },
  chipOn: { backgroundColor: C.ink },
  chipText: { color: C.ink, fontWeight: '600' },
  chipTextOn: { color: '#fff' },
  error: { color: C.red, marginTop: 8 },
  row: { flexDirection: 'row', alignItems: 'center' },
});
