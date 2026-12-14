import { create } from 'zustand';

import { api } from './api';

/** Unread notification count, shown on the Feed tab and the bell. */
export const useSocial = create<{ unread: number; refresh: () => Promise<void>; clear: () => void }>((set) => ({
  unread: 0,
  refresh: async () => {
    try {
      const r = await api.unreadCount();
      set({ unread: r.unread });
    } catch {
      /* offline: keep the old number */
    }
  },
  clear: () => set({ unread: 0 }),
}));
