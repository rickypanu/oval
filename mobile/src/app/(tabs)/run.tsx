import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import ShareCard from '../../components/social/ShareCard';
import Icon, { type IconName } from '../../components/ui/Icon';
import Segmented from '../../components/ui/Segmented';
import WorkoutLog from '../../components/WorkoutLog';
import RunLive3D from '../../components/RunLive3D';
import VerificationBadge from '../../components/VerificationBadge';
import { api } from '../../lib/api';
import { fmtDuration, fmtKm, fmtPace } from '../../lib/format';
import { activeRunId, ensureRunPermissions, startTracking, stopTracking } from '../../lib/locationTask';
import { startSteps, stopSteps } from '../../lib/motion';
import { useAuth, useRun } from '../../lib/store';
import { colors, radius, shadow, type } from '../../theme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { PostDraft, Run } from '../../lib/types';

const STATUS_TEXT: Record<string, string> = {
  waiting: 'Waiting for GPS…',
  on_track: 'On the track',
  on_field: 'On the field (not counting distance)',
  outside: 'Outside the ground: move onto the ground to record',
};

const PR_NAMES: Record<string, string> = { best_400m_s: '400 m', best_1k_s: '1 km', best_5k_s: '5 km' };

function RunPanel({ header }: { header: React.ReactNode }) {
  const { runId, snapshot, pending, lastError, setRunId } = useRun();
  const [busy, setBusy] = useState(false);
  const insets = useSafeAreaInsets();
  const [result, setResult] = useState<Run | null>(null);
  const me = useAuth((st) => st.user);
  const [shareDraft, setShareDraft] = useState<PostDraft | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [show3d, setShow3d] = useState(false);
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
  const verifyText = stepsStatus === 'ok'
    ? 'Keeps the screen on so the step counter can verify your run.'
    : stepsStatus === 'denied'
      ? 'Allow "Physical activity" for Ovalo to verify runs. This run counts as GPS only.'
      : stepsStatus === 'unavailable'
        ? 'This phone has no step counter. This run counts as GPS only.'
        : 'Starting the step counter…';
  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={[styles.wrap, { paddingTop: insets.top + 12 }]}>
      {runId ? (
        <>
          <View style={[styles.live, shadow.lg]}>
            <View style={styles.statusPill}>
              <View style={[styles.statusDot, { backgroundColor: s?.status === 'on_track' ? colors.green : colors.amber }]} />
              <Text style={styles.statusText}>{STATUS_TEXT[s?.status ?? 'waiting']}</Text>
            </View>
            <Text style={styles.big}>{fmtKm(s?.distance_m ?? 0)}</Text>
            <View style={styles.liveRow}>
              <LiveStat icon="time-outline" label="Time" value={fmtDuration(s?.duration_s ?? 0)} />
              <LiveStat icon="speedometer-outline" label="Pace" value={fmtPace(s?.pace_s_per_km)} />
            </View>
          </View>
          <Pressable style={[styles.live3d, shadow.md]} onPress={() => setShow3d(true)} accessibilityLabel="Open live 3D view">
            <View style={styles.live3dIcon}><Icon name="navigate" size={20} color={colors.white} /></View>
            <View style={{ flex: 1 }}>
              <Text style={styles.live3dTitle}>Live 3D view</Text>
              <Text style={styles.live3dSub}>See yourself running on the ground, with your speed</Text>
            </View>
            <Icon name="chevron-forward" size={20} color={colors.faint} />
          </Pressable>
          <View style={styles.row}>
            <Stat icon="repeat" label="Laps" value={String(s?.laps ?? 0)} />
            <Stat icon="flag-outline" label="Last lap" value={fmtDuration(s?.last_lap_s)} />
            <Stat icon="pulse" label="Cadence" value={s?.cadence_spm ? `${s.cadence_spm}` : '--'} />
          </View>
          <View style={[styles.verify, shadow.sm]}>
            <View style={[styles.verifyIcon, { backgroundColor: verifiedMode && stepsStatus === 'ok' ? colors.greenSoft : colors.soft }]}>
              <Icon name="shield-checkmark" size={20} color={verifiedMode && stepsStatus === 'ok' ? colors.green : colors.faint} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.verifyTitle}>Verified mode</Text>
              <Text style={styles.verifyText}>{verifyText}</Text>
            </View>
            <Switch value={verifiedMode} onValueChange={setVerifiedMode} disabled={stepsStatus !== 'ok'}
              trackColor={{ true: colors.green, false: '#D5DAE3' }} thumbColor={colors.white} />
          </View>
          {(pending > 5 || lastError) && (
            <View style={styles.warn}>
              <Icon name="cloud-upload-outline" size={16} color={colors.amber} />
              <Text style={styles.warnText}>Weak network: {pending} points waiting. They’ll upload automatically.</Text>
            </View>
          )}
          <Pressable style={({ pressed }) => [styles.finish, shadow.md, pressed && { opacity: 0.9 }]} onPress={stop} disabled={busy}>
            {busy ? <ActivityIndicator color={colors.white} /> : (
              <><Icon name="stop" size={20} color={colors.white} /><Text style={styles.btnText}>Finish run</Text></>
            )}
          </Pressable>
        </>
      ) : !result ? (
        <View style={styles.ready}>
          <View style={{ alignSelf: 'stretch', marginBottom: 18 }}>{header}</View>
          <Text style={styles.h1}>Ready to run?</Text>
          <Text style={styles.lead}>Start on the main oval or the outer track. Laps count themselves.</Text>
          <Pressable onPress={start} disabled={busy} accessibilityRole="button" accessibilityLabel="Start run"
            style={({ pressed }) => [styles.startOuter, pressed && { transform: [{ scale: 0.97 }] }]}>
            <View style={[styles.start, shadow.lg]}>
              {busy ? <ActivityIndicator color={colors.white} size="large" /> : (
                <><Icon name="play" size={44} color={colors.white} style={{ marginLeft: 6 }} /><Text style={styles.startText}>START</Text></>
              )}
            </View>
          </Pressable>
          <View style={styles.tips}>
            <Tip icon="repeat" text="Automatic laps" />
            <Tip icon="lock-closed-outline" text="Works with the phone locked" />
            <Tip icon="shield-checkmark-outline" text="Verified runs on the leaderboards" />
          </View>
        </View>
      ) : null}

      {result && (
        <View style={[styles.result, shadow.md]}>
          <View style={styles.resultHead}>
            <View style={styles.doneIcon}><Icon name="checkmark" size={22} color={colors.white} /></View>
            <View style={{ flex: 1 }}>
              <Text style={styles.h2}>Run saved</Text>
              <Text style={type.small}>{fmtKm(result.distance_m)} in {fmtDuration(result.duration_s)} · avg {fmtPace(result.avg_pace_s_per_km)}</Text>
            </View>
          </View>
          {!!result.new_prs?.length && (
            <View style={styles.pr}>
              <Icon name="trophy" size={18} color={colors.amber} />
              <Text style={styles.prText}>New personal best: {result.new_prs.map((p) => PR_NAMES[p] ?? p).join(', ')}</Text>
            </View>
          )}
          <VerificationBadge v={result.verification} />
          {!!result.laps?.length && (
            <View style={styles.laps}>
              {result.laps.map((lap) => (
                <View key={lap.n} style={styles.lap}>
                  <Text style={styles.lapN}>Lap {lap.n}</Text>
                  <Text style={styles.lapT}>{fmtDuration(lap.time_s)}</Text>
                  <Text style={styles.lapTrack}>{lap.track_id === 'track400' ? 'oval' : 'outer'}</Text>
                </View>
              ))}
            </View>
          )}
          <Pressable style={[styles.btn, shadow.sm]} onPress={() => router.push({ pathname: '/compose', params: { run: result.id } })}>
            <Icon name="paper-plane" size={18} color={colors.white} /><Text style={styles.btnText}>Post to feed</Text>
          </Pressable>
          <View style={styles.twoBtns}>
            <Pressable style={styles.ghostBtn} onPress={() => openShare(result.id)} disabled={shareBusy}>
              {shareBusy ? <ActivityIndicator color={colors.navy} /> : <><Icon name="image-outline" size={18} color={colors.navy} /><Text style={styles.ghostText}>Share picture</Text></>}
            </Pressable>
            <Pressable style={styles.ghostBtn} onPress={() => router.push({ pathname: '/run/[id]', params: { id: result.id } })}>
              <Icon name="stats-chart-outline" size={18} color={colors.navy} /><Text style={styles.ghostText}>Splits & route</Text>
            </Pressable>
          </View>
          <Pressable onPress={() => setResult(null)} style={{ alignItems: 'center', marginTop: 14 }}>
            <Text style={[type.small, { fontWeight: '700' }]}>Start another run</Text>
          </Pressable>
        </View>
      )}
      <RunLive3D visible={show3d && !!runId} onClose={() => setShow3d(false)} snapshot={snapshot} />
      {shareDraft && (
        <ShareCard visible onClose={() => setShareDraft(null)} user={me ? { id: me.id, name: me.name, username: me.username, avatar_color: me.avatar_color } : null}
          kind="run" snapshot={shareDraft.snapshot} verified={shareDraft.verified} />
      )}
    </ScrollView>
  );
}

function Stat({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  return (
    <View style={[styles.stat, shadow.sm]}>
      <Icon name={icon} size={16} color={colors.orange} />
      <Text style={styles.statValue}>{value}</Text>
      <Text style={type.tiny}>{label}</Text>
    </View>
  );
}

function LiveStat({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <Icon name={icon} size={14} color="#AFC0DC" />
        <Text style={styles.liveLabel}>{label}</Text>
      </View>
      <Text style={styles.liveValue}>{value}</Text>
    </View>
  );
}

function Tip({ icon, text }: { icon: IconName; text: string }) {
  return (
    <View style={styles.tip}>
      <View style={styles.tipIcon}><Icon name={icon} size={17} color={colors.navy} /></View>
      <Text style={styles.tipText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 16, paddingBottom: 40 },
  h1: { ...type.display, textAlign: 'center' },
  h2: { ...type.h1, fontSize: 20 },
  lead: { ...type.body, color: colors.muted, textAlign: 'center', marginTop: 8, paddingHorizontal: 20 },
  ready: { alignItems: 'center', paddingTop: 0 },
  startOuter: { marginTop: 36, width: 190, height: 190, borderRadius: 95, backgroundColor: 'rgba(255,91,46,0.12)', alignItems: 'center', justifyContent: 'center' },
  start: { width: 150, height: 150, borderRadius: 75, backgroundColor: colors.orange, alignItems: 'center', justifyContent: 'center' },
  startText: { color: colors.white, fontWeight: '900', letterSpacing: 2, fontSize: 15, marginTop: 2 },
  tips: { alignSelf: 'stretch', marginTop: 36, gap: 10 },
  tip: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.card, borderRadius: radius.md, padding: 12 },
  tipIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' },
  tipText: { ...type.body, fontWeight: '600', flex: 1 },
  live: { backgroundColor: colors.navy, borderRadius: radius.xl, padding: 20, alignItems: 'center' },
  statusPill: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 6 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { color: colors.white, fontWeight: '700', fontSize: 13 },
  big: { fontSize: 64, fontWeight: '900', color: colors.white, marginVertical: 10, letterSpacing: -1.5, fontVariant: ['tabular-nums'] },
  liveRow: { flexDirection: 'row', alignSelf: 'stretch', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.18)', paddingTop: 14 },
  liveLabel: { color: '#AFC0DC', fontSize: 12, fontWeight: '700' },
  liveValue: { color: colors.white, fontSize: 24, fontWeight: '800', marginTop: 2, fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', gap: 10, marginTop: 12 },
  live3d: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12, backgroundColor: colors.card, borderRadius: radius.md, padding: 12 },
  live3dIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.orange, alignItems: 'center', justifyContent: 'center' },
  live3dTitle: { fontWeight: '800', color: colors.ink, fontSize: 15 },
  live3dSub: { color: colors.muted, fontSize: 12.5, marginTop: 1 },
  stat: { flex: 1, backgroundColor: colors.card, borderRadius: radius.md, padding: 12, gap: 4 },
  statValue: { fontSize: 20, fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'] },
  verify: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12, backgroundColor: colors.card, borderRadius: radius.md, padding: 12 },
  verifyIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  verifyTitle: { fontWeight: '800', color: colors.ink },
  verifyText: { color: colors.muted, marginTop: 2, fontSize: 12.5, lineHeight: 17 },
  warn: { flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 12, backgroundColor: colors.amberSoft, borderRadius: radius.sm, padding: 10 },
  warnText: { color: '#7A4B06', flex: 1, fontSize: 12.5 },
  finish: { marginTop: 22, flexDirection: 'row', gap: 10, backgroundColor: colors.ink, borderRadius: radius.lg, paddingVertical: 17, alignItems: 'center', justifyContent: 'center' },
  btn: { marginTop: 18, flexDirection: 'row', gap: 8, backgroundColor: colors.orange, borderRadius: radius.md, paddingVertical: 15, alignItems: 'center', justifyContent: 'center' },
  btnText: { color: colors.white, fontSize: 16, fontWeight: '800' },
  twoBtns: { flexDirection: 'row', gap: 10, marginTop: 10 },
  ghostBtn: { flex: 1, flexDirection: 'row', gap: 7, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, paddingVertical: 13,
    borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  ghostText: { color: colors.navy, fontWeight: '800', fontSize: 14 },
  result: { marginTop: 8, backgroundColor: colors.card, borderRadius: radius.xl, padding: 18 },
  resultHead: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 6 },
  doneIcon: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' },
  pr: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, backgroundColor: colors.amberSoft, borderRadius: radius.sm, padding: 10 },
  prText: { color: '#7A4B06', fontWeight: '800', flex: 1 },
  laps: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  lap: { backgroundColor: colors.soft, borderRadius: radius.sm, paddingHorizontal: 10, paddingVertical: 7, minWidth: 92 },
  lapN: { fontSize: 11, fontWeight: '800', color: colors.muted },
  lapT: { fontSize: 16, fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'] },
  lapTrack: { fontSize: 10, color: colors.faint, fontWeight: '700' },
});

/** The centre tab: start a run, or log a workout (camera counting included). */
export default function RunTab() {
  const runId = useRun((st) => st.runId);
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<'run' | 'workout'>('run');
  const sw = (
    <Segmented value={tab} onChange={setTab} items={[
      { key: 'run', label: 'Run', icon: 'walk' },
      { key: 'workout', label: 'Workout', icon: 'barbell' },
    ]} style={{ alignSelf: 'stretch' }} stretch />
  );
  if (tab === 'workout' && !runId) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <View style={{ paddingTop: insets.top + 12, paddingHorizontal: 16 }}>{sw}</View>
        <WorkoutLog topPad={14} />
      </View>
    );
  }
  return <RunPanel header={sw} />;
}
