import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';

/**
 * The Ovalo server. Fixed for everyone: app.json "extra.apiUrl" (or EXPO_PUBLIC_API_URL when building).
 */
const fromExtra = (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl;
export const DEFAULT_API_URL = clean(process.env.EXPO_PUBLIC_API_URL || fromExtra || 'https://oval-6q42.onrender.com');
const OLD_SERVER_KEY = 'ovalo_server_url';   // older builds let users change the server; forget that choice

let cleaned = false;

function clean(url: string): string {
  let u = url.trim().replace(/\/+$/, '');
  if (u && !/^https?:\/\//.test(u)) u = `https://${u}`;
  return u;
}

export function apiUrl(): string {
  return DEFAULT_API_URL;
}

export function wsUrl(): string {
  return DEFAULT_API_URL.replace(/^http/, 'ws');
}

/** Kept for the callers that await it before the first request; also clears an old saved server address. */
export async function loadServerUrl(): Promise<string> {
  if (!cleaned) {
    cleaned = true;
    SecureStore.deleteItemAsync(OLD_SERVER_KEY).catch(() => {});
  }
  return DEFAULT_API_URL;
}

export const RUN_TASK = 'ovalo-run-tracking';
export const FREE_TASK = 'ovalo-free-activity';
export const FLUSH_EVERY_MS = 3000;     // send buffered GPS points every ~3 s
export const VIEWER_PING_MS = 15000;    // re-confirm "I am at the ground" this often
