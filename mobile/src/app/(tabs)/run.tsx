import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import ShareCard from '../../components/social/ShareCard';
import VerificationBadge from '../../components/VerificationBadge';
import { api } from '../../lib/api';
import { fmtDuration, fmtKm, fmtPace } from '../../lib/format';
import { activeRunId, ensureRunPermissions, startTracking, stopTracking } from '../../lib/locationTask';
import { startSteps, stopSteps } from '../../lib/motion';
import { useAuth, useRun } from '../../lib/store';
import type { PostDraft, Run } from '../../lib/types';

const STATUS_TEXT: Record<string, string> = {
  waiting: 'Waiting for GPS…',
  on_track: 'On the track',
  on_field: 'On the field (not counting distance)',
  outside: 'Outside the ground: move onto the ground to record',
};

const PR_NAMES: Record<string, string> = { best_400m_s: '400 m', best_1k_s: '1 km', best_5k_s: '5 km' };

export default function RunScreen() {
  const { runId, snapshot, pending, lastError, setRunId } = useRun();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Run | null>(null);
  const me = useAuth((st) => st.user);
  const [shareDraft, setShareDraft] = useState<PostDraft | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const openShare = async (runId: string) => {
    setShareBusy(true);
    try { setShareDraft(await api.runDraft(runId)); }
    catch (e) { Alert.alert('Could not make the picture', e instanceof Error ? e.message : ''); }
    finally { setShareBusy(false); }
  };
  const [verifiedMode, setVerifiedMode] = useState(true);
  const [stepsStatus, setStepsStatus] = useState<'ok' | 'unavailable' | 'denied' | null>(null);

  // "Verified mode": keep the screen on so the step counter keeps working (Android pauses it in background)
  useEffect(() => {
    if (runId && verifiedMode) activateKeepAwakeAsync('run').catch(() => {});
    else deactivateKeepAwake('run').catch(() => {});
    return () => { deactivateKeepAwake('run').catch(() => {}); };
  }, [runId, verifiedMode]);

  // restart the step counter after the app was reopened mid-run
  useEffect(() => {
    if (runId && stepsStatus === null) startSteps().then(setStepsStatus);
  }, [runId, stepsStatus]);

  // resume if the app was closed during a run
  useEffect(() => {
    activeRunId().then((id) => { if (id) setRunId(id); });
  }, [setRunId]);

  const start = async () => {
    setBusy(true);
    setResult(null);
    try {
      const problem = await ensureRunPermissions();
      if (problem) {
        Alert.alert('Location needed', problem);
        return;
      }
      const run = await api.startRun();
      setStepsStatus(await startSteps());
      await startTracking(run.id);
      setRunId(run.id);
    } catch (e) {
      Alert.alert('Could not start', e instanceof Error ? e.message : 'Unknown error');
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    setBusy(true);
    try {
      const id = (await stopTracking()) ?? runId;
      stopSteps();
      setStepsStatus(null);
      if (id) setResult(await api.endRun(id));
      setRunId(null);
    } catch (e) {
      Alert.alert('Could not finish the run', e instanceof Error ? e.message : 'Try again');
    } finally {
      setBusy(false);
    }
  };

  const s = snapshot;
  return (
    <ScrollView contentContainerStyle={styles.wrap}>
      {runId ? (
        <>
          <Text style={styles.status}>{STATUS_TEXT[s?.status ?? 'waiting']}</Text>
          <Text style={styles.big}>{fmtKm(s?.distance_m ?? 0)}</Text>
          <View style={styles.row}>
            <Stat label="Time" value={fmtDuration(s?.duration_s ?? 0)} />
            <Stat label="Pace" value={fmtPace(s?.pace_s_per_km)} />
          </View>
          <View style={styles.row}>
            <Stat label="Laps" value={String(s?.laps ?? 0)} />
            <Stat label="Last lap" value={fmtDuration(s?.last_lap_s)} />
            <Stat label="Cadence" value={s?.cadence_spm ? `${s.cadence_spm}` : '--'} />
          </View>
          <View style={styles.verify}>
            <View style={{ flex: 1 }}>
              <Text style={styles.verifyTitle}>Verified mode</Text>
              <Text style={styles.verifyText}>
                {stepsStatus === 'ok'
                  ? 'Keeps the screen on so the step counter can verify your run (✓ on leaderboards).'
                  : stepsStatus === 'denied'
                    ? 'Allow "Physical activity" for Ovalo to verify runs. This run will count as GPS only.'
                    : stepsStatus === 'unavailable'
                      ? 'This phone has no step counter. This run will count as GPS only.'
                      : 'Starting step counter…'}
              </Text>
            </View>
            <Switch value={verifiedMode} onValueChange={setVerifiedMode} disabled={stepsStatus !== 'ok'} />
          </View>
          {(pending > 5 || lastError) && (
            <Text style={styles.warn}>Weak network: {pending} points waiting to upload. They will be sent automatically.</Text>
          )}
          <Pressable style={[styles.btn, styles.stop]} onPress={stop} disabled={busy}>
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Finish run</Text>}
          </Pressable>
        </>
      ) : (
        <>
          <Text style={styles.h1}>Ready to run?</Text>
          <Text style={styles.muted}>
            Start on the 400 m track or the outer boundary track. Laps are counted automatically, and you
            can lock your phone: tracking continues in the background.
          </Text>
          <Pressable style={styles.btn} onPress={start} disabled={busy}>
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Start run</Text>}
          </Pressable>
        </>
      )}

      {result && (
        <View style={styles.result}>
          <Text style={styles.h2}>Run saved</Text>
          <Text style={styles.muted}>
            {fmtKm(result.distance_m)} in {fmtDuration(result.duration_s)} · avg {fmtPace(result.avg_pace_s_per_km)}
          </Text>
          {!!result.new_prs?.length && (
            <Text style={styles.pr}>New personal best: {result.new_prs.map((p) => PR_NAMES[p] ?? p).join(', ')}</Text>
          )}
          <VerificationBadge v={result.verification} />
          {result.laps?.map((lap) => (
            <Text key={lap.n} style={styles.lap}>
              Lap {lap.n} ({lap.track_id === 'track400' ? '400 m' : 'outer'}): {fmtDuration(lap.time_s)}
            </Text>
          ))}
          <Pressable style={[styles.btn, { marginTop: 16 }]} onPress={() => router.push({ pathname: '/compose', params: { run: result.id } })}>
            <Text style={styles.btnText}>Post to feed</Text>
          </Pressable>
          <Pressable style={[styles.btn, styles.ghostBtn, { marginTop: 10 }]} onPress={() => openShare(result.id)} disabled={shareBusy}>
            {shareBusy ? <ActivityIndicator color="#1d3557" /> : <Text style={[styles.btnText, { color: '#1d3557' }]}>Share picture</Text>}
          </Pressable>
          <Pressable style={[styles.btn, styles.stop, { marginTop: 10 }]} onPress={() => router.push({ pathname: '/run/[id]', params: { id: result.id } })}>
            <Text style={styles.btnText}>Splits, pace chart and route</Text>
          </Pressable>
        </View>
      )}
      {shareDraft && (
        <ShareCard visible onClose={() => setShareDraft(null)} user={me ? { id: me.id, name: me.name, username: me.username, avatar_color: me.avatar_color } : null}
          kind="run" snapshot={shareDraft.snapshot} verified={shareDraft.verified} />
      )}
    </ScrollView>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 20, paddingBottom: 40 },
  h1: { fontSize: 26, fontWeight: '800', color: '#1d3557', marginTop: 20 },
  h2: { fontSize: 20, fontWeight: '700', color: '#1d3557' },
  muted: { color: '#4a5568', marginTop: 8, lineHeight: 21 },
  status: { textAlign: 'center', color: '#2f855a', fontWeight: '600', marginTop: 10 },
  big: { fontSize: 56, fontWeight: '800', textAlign: 'center', color: '#1d3557', marginVertical: 12 },
  row: { flexDirection: 'row', gap: 12, marginTop: 12 },
  stat: { flex: 1, backgroundColor: '#fff', borderRadius: 14, padding: 14, borderWidth: 1, borderColor: '#e2e8f0' },
  statLabel: { color: '#718096', fontSize: 13 },
  statValue: { fontSize: 22, fontWeight: '700', color: '#1d3557', marginTop: 4 },
  btn: { marginTop: 28, backgroundColor: '#E4572E', borderRadius: 14, padding: 17, alignItems: 'center' },
  stop: { backgroundColor: '#1d3557' },
  ghostBtn: { backgroundColor: '#fff', borderWidth: 2, borderColor: '#1d3557', padding: 15 },
  btnText: { color: '#fff', fontSize: 18, fontWeight: '700' },
  warn: { color: '#b7791f', marginTop: 12 },
  verify: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14, backgroundColor: '#fff', borderRadius: 14, padding: 12, borderWidth: 1, borderColor: '#e2e8f0' },
  verifyTitle: { fontWeight: '700', color: '#1d3557' },
  verifyText: { color: '#4a5568', marginTop: 2, fontSize: 13 },
  result: { marginTop: 28, backgroundColor: '#fff', borderRadius: 14, padding: 16, borderWidth: 1, borderColor: '#e2e8f0' },
  pr: { color: '#2f855a', fontWeight: '700', marginTop: 8 },
  lap: { marginTop: 6, color: '#2d3748' },
});
