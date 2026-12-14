import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

import { TOKEN_KEY } from './api';
import { loadServerUrl } from './config';
import type { GroundInfo, LiveRunner, RunSnapshot, User } from './types';

type AuthState = {
  token: string | null;
  user: User | null;
  ready: boolean;
  setSession: (token: string, user: User) => Promise<void>;
  setUser: (user: User) => void;
  logout: () => Promise<void>;
  pushIssue: string | null;
  setPushIssue: (issue: string | null) => void;
  restore: () => Promise<void>;
};

export const useAuth = create<AuthState>((set) => ({
  token: null,
  user: null,
  ready: false,
  setSession: async (token, user) => {
    await SecureStore.setItemAsync(TOKEN_KEY, token);
    set({ token, user });
  },
  setUser: (user) => set({ user }),
  logout: async () => {
    // imported lazily to keep this store free of native-module side effects at import time
    try {
      const [{ unregisterPush }, { googleSignOut }] = await Promise.all([import('./notifications'), import('./googleAuth')]);
      await unregisterPush();
      await googleSignOut();
    } catch {
      /* offline or push not set up: still log out below */
    }
    await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => {});
    set({ token: null, user: null });
  },
  pushIssue: null,
  setPushIssue: (pushIssue) => set({ pushIssue }),
  restore: async () => {
    let token: string | null = null;
    try {
      await loadServerUrl();
      token = await SecureStore.getItemAsync(TOKEN_KEY);
    } catch {
      /* unreadable secure storage (e.g. after reinstall): start logged out */
    }
    set({ token, ready: true });
  },
}));

type LiveState = {
  ground: GroundInfo | null;
  runners: LiveRunner[];
  receivedAt: number;
  connected: boolean;
  access: 'unknown' | 'allowed' | 'locked';
  lockedMessage: string;
  runnersCount: number;
  setGround: (g: GroundInfo) => void;
  setRunners: (r: LiveRunner[]) => void;
  setLocked: (message: string, count: number) => void;
  setConnected: (c: boolean) => void;
  setAccess: (a: 'allowed' | 'locked') => void;
};

export const useLive = create<LiveState>((set) => ({
  ground: null,
  runners: [],
  receivedAt: 0,
  connected: false,
  access: 'unknown',
  lockedMessage: '',
  runnersCount: 0,
  setGround: (ground) => set({ ground }),
  setRunners: (runners) => set({ runners, receivedAt: Date.now(), access: 'allowed', runnersCount: runners.length }),
  setLocked: (lockedMessage, runnersCount) => set({ lockedMessage, runnersCount, access: 'locked', runners: [] }),
  setConnected: (connected) => set({ connected }),
  setAccess: (access) => set({ access }),
}));

type RunState = {
  runId: string | null;
  snapshot: RunSnapshot | null;
  pending: number;          // GPS points waiting to be sent
  lastError: string | null;
  setRunId: (id: string | null) => void;
  setSnapshot: (s: RunSnapshot) => void;
  setPending: (n: number) => void;
  setError: (e: string | null) => void;
};

// The background task writes here too: when the app is open it shares this JS runtime.
export const useRun = create<RunState>((set) => ({
  runId: null,
  snapshot: null,
  pending: 0,
  lastError: null,
  setRunId: (runId) => set({ runId, snapshot: null }),
  setSnapshot: (snapshot) => set({ snapshot, lastError: null }),
  setPending: (pending) => set({ pending }),
  setError: (lastError) => set({ lastError }),
}));
