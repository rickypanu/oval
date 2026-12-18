import * as Battery from 'expo-battery';

/** This phone's battery for the live ground (Snapchat-style). Never throws; null if the phone can't tell. */
export async function readBattery(): Promise<{ battery: number; charging: boolean } | null> {
  try {
    const level = await Battery.getBatteryLevelAsync();
    if (!(level >= 0)) return null;
    const state = await Battery.getBatteryStateAsync();
    return {
      battery: Math.max(0, Math.min(100, Math.round(level * 100))),
      charging: state === Battery.BatteryState.CHARGING || state === Battery.BatteryState.FULL,
    };
  } catch {
    return null;
  }
}
