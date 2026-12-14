/**
 * Remembers what the app was doing, so that if Android closes it (a native crash that
 * JavaScript cannot catch), the NEXT launch knows where it happened:
 *  - "boot": the app closed while starting up
 *  - "3d":   the app closed while opening the 3D ground view (OpenGL)
 * After a 3D crash the Ground tab starts without 3D, so the rest of the app keeps working.
 */
import * as SecureStore from 'expo-secure-store';

export type CrashStage = 'boot' | '3d';

const KEYS: Record<CrashStage, string> = { boot: 'ovalo_busy_boot', '3d': 'ovalo_busy_3d' };
export const STAGE_TEXT: Record<CrashStage, string> = {
  boot: 'while starting',
  '3d': 'while opening the 3D ground view',
};

let previous: CrashStage | null | undefined;

async function get(stage: CrashStage): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(KEYS[stage])) === '1';
  } catch {
    return false;
  }
}

/** Mark that the app is in (busy=true) or safely past (busy=false) a risky stage. */
export async function setBusy(stage: CrashStage, busy: boolean): Promise<void> {
  try {
    if (busy) await SecureStore.setItemAsync(KEYS[stage], '1');
    else await SecureStore.deleteItemAsync(KEYS[stage]);
  } catch {
    /* best effort */
  }
}

/** Call once at launch: reads how the previous launch ended, then starts tracking this one. */
export async function beginLaunch(): Promise<CrashStage | null> {
  if (previous !== undefined) return previous;
  const [boot, gl] = await Promise.all([get('boot'), get('3d')]);
  previous = gl ? '3d' : boot ? 'boot' : null;
  await setBusy('3d', false);
  await setBusy('boot', true);
  return previous;
}

/** How the previous launch ended (null = normally). Valid after beginLaunch(). */
export function lastCrash(): CrashStage | null {
  return previous ?? null;
}
