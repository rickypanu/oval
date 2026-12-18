/**
 * Background GPS for runs.
 *
 * defineTask MUST run at module scope (imported from the root layout), because
 * Android can start the task while no React component is mounted.
 * Points are buffered and sent in small HTTP batches: more reliable than a
 * WebSocket when the screen is off.
 */
import * as Location from 'expo-location';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';

import { ACTIVE_RUN_KEY, api, type GpsPoint } from './api';
import { FLUSH_EVERY_MS, RUN_TASK } from './config';
import { readBattery } from './battery';
import { motionSample, type MotionSample } from './motion';
import { useAuth, useRun } from './store';

const MAX_BUFFER = 600; // ~10 minutes offline at 1 Hz
let buffer: GpsPoint[] = [];
let motionBuffer: MotionSample[] = [];
let lastFlush = 0;
let flushing = false;

export async function flushPoints(force = false): Promise<void> {
  if (flushing || buffer.length === 0) return;
  if (!force && Date.now() - lastFlush < FLUSH_EVERY_MS) return;
  const runId = await SecureStore.getItemAsync(ACTIVE_RUN_KEY);
  if (!runId) {
    buffer = [];
    return;
  }
  flushing = true;
  const batch = buffer.slice(0, 120);
  const motion = motionBuffer.slice(0, 120);
  try {
    // battery % goes up only if you turned on "Show my battery" (the server checks again)
    const power = useAuth.getState().user?.privacy.show_battery ? await readBattery() : null;
    const snap = await api.sendPoints(runId, batch, motion, power);
    buffer = buffer.slice(batch.length);
    motionBuffer = motionBuffer.slice(motion.length);
    lastFlush = Date.now();
    useRun.getState().setSnapshot(snap);
  } catch (e) {
    useRun.getState().setError(e instanceof Error ? e.message : 'network error');
  } finally {
    flushing = false;
    useRun.getState().setPending(buffer.length);
  }
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(RUN_TASK, async ({ data, error }) => {
  if (error || !data) return;
  for (const loc of data.locations) {
    buffer.push({
      lat: loc.coords.latitude,
      lng: loc.coords.longitude,
      accuracy: loc.coords.accuracy ?? 30,
      ts: loc.timestamp,
      mocked: loc.mocked === true, // Android: location came from a fake-GPS app
    });
  }
  const m = motionSample();   // only while the app is open (Android pauses step updates in background)
  if (m) motionBuffer.push(m);
  if (motionBuffer.length > MAX_BUFFER) motionBuffer = motionBuffer.slice(motionBuffer.length - MAX_BUFFER);
  if (buffer.length > MAX_BUFFER) buffer = buffer.slice(buffer.length - MAX_BUFFER);
  await flushPoints();
});

export async function ensureRunPermissions(): Promise<string | null> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') return 'Location permission is needed to track your run.';
  const bg = await Location.requestBackgroundPermissionsAsync();
  if (bg.status !== 'granted') {
    return 'Choose "Allow all the time" so your run keeps recording with the screen off.';
  }
  return null;
}

export async function startTracking(runId: string): Promise<void> {
  await SecureStore.setItemAsync(ACTIVE_RUN_KEY, runId);
  buffer = [];
  motionBuffer = [];
  await Location.startLocationUpdatesAsync(RUN_TASK, {
    accuracy: Location.Accuracy.BestForNavigation,
    timeInterval: 1000,
    distanceInterval: 0,
    pausesUpdatesAutomatically: false,
    activityType: Location.ActivityType.Fitness,
    foregroundService: {
      notificationTitle: 'Ovalo is recording your run',
      notificationBody: 'Tap to open. Stop the run in the app to finish.',
      notificationColor: '#E4572E',
      killServiceOnDestroy: false,
    },
  });
}

export async function stopTracking(): Promise<string | null> {
  if (await Location.hasStartedLocationUpdatesAsync(RUN_TASK)) {
    await Location.stopLocationUpdatesAsync(RUN_TASK);
  }
  await flushPoints(true);
  const runId = await SecureStore.getItemAsync(ACTIVE_RUN_KEY);
  await SecureStore.deleteItemAsync(ACTIVE_RUN_KEY);
  buffer = [];
  motionBuffer = [];
  return runId;
}

export async function activeRunId(): Promise<string | null> {
  return SecureStore.getItemAsync(ACTIVE_RUN_KEY);
}
