import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { api } from '../lib/api';
import type { CoachNote } from '../lib/types';

/** AI coach note for a finished run (written by Gemini, or the rule-based coach as a fallback). */
export default function CoachCard({ runId, mine }: { runId: string; mine: boolean }) {
  const [note, setNote] = useState<CoachNote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    let alive = true;
    // the note is written in the background when the run ends: retry briefly if it isn't there yet
    const load = (tries: number) =>
      api.coach(runId).then((n) => alive && setNote(n)).catch(() => {
        if (alive && tries > 0) setTimeout(() => load(tries - 1), 1500);
        else if (alive) setError(true);
      });
    load(3);
    return () => { alive = false; };
  }, [runId]);

  const again = async () => {
    setBusy(true);
    try {
      setNote(await api.regenerateCoach(runId));
    } catch {
      /* keep the old note */
    } finally {
      setBusy(false);
    }
  };

  if (error) return null;
  return (
    <View style={styles.box}>
      <View style={styles.head}>
        <Text style={styles.title}>Coach</Text>
        {note && <Text style={styles.by}>{note.source === 'gemini' ? 'AI coach' : 'Ovalo coach'}</Text>}
      </View>
      {note ? <Text style={styles.text}>{note.text}</Text> : <ActivityIndicator style={{ marginVertical: 8 }} />}
      {mine && note && (
        <Pressable onPress={again} disabled={busy} style={styles.again}>
          <Text style={styles.againText}>{busy ? 'Writing…' : 'New note'}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: '#1d3557', borderRadius: 14, padding: 14, marginTop: 16 },
  head: { flexDirection: 'row', alignItems: 'center' },
  title: { color: '#fff', fontSize: 17, fontWeight: '800' },
  by: { marginLeft: 'auto', color: '#a3bffa', fontSize: 12 },
  text: { color: '#f7fafc', marginTop: 8, lineHeight: 21, fontSize: 15 },
  again: { alignSelf: 'flex-start', marginTop: 10, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.15)' },
  againText: { color: '#fff', fontWeight: '600' },
});
