/**
 * Crash reports: when something closes or breaks on a phone, send what happened (phone model, Android version,
 * where it broke) to the server, so it can be fixed without asking anyone for their phone model.
 * Nothing personal is sent: no location, no contacts, only the phone type and the error.
 */
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { apiUrl } from './config';

const INSTALL_KEY = 'ovalo_install_id';

async function installId(): Promise<string> {
  try {
    let id = await SecureStore.getItemAsync(INSTALL_KEY);
    if (!id) {
      id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
      await SecureStore.setItemAsync(INSTALL_KEY, id);
    }
    return id;
  } catch {
    return '';
  }
}

export function deviceInfo() {
  const c = (Platform.constants ?? {}) as { Brand?: string; Manufacturer?: string; Model?: string; Release?: string; Version?: number };
  return {
    brand: String(c.Brand ?? c.Manufacturer ?? ''),
    model: String(c.Model ?? ''),
    os: Platform.OS,
    os_version: String(c.Release ?? Platform.Version ?? ''),
    api_level: typeof c.Version === 'number' ? c.Version : typeof Platform.Version === 'number' ? Platform.Version : null,
  };
}

/** "Xiaomi Redmi Note 12 · Android 14" */
export function deviceName(): string {
  const d = deviceInfo();
  return `${d.brand ? d.brand[0].toUpperCase() + d.brand.slice(1) : ''} ${d.model}`.trim() + (d.os === 'android' ? ` · Android ${d.os_version}` : '');
}

/** Fire-and-forget: never throws, never slows the app down. */
export async function reportCrash(stage: string, message: string, detail = '', token?: string | null): Promise<void> {
  try {
    await fetch(`${apiUrl()}/diag/crash`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({
        stage, message: message.slice(0, 1900), detail: detail.slice(0, 3900),
        device: { ...deviceInfo(), install_id: await installId() },
        app_version: String(Constants.expoConfig?.version ?? ''),
      }),
    });
  } catch {
    /* offline: not important enough to retry */
  }
}
