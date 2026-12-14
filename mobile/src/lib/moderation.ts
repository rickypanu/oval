import { Alert } from 'react-native';

import { api } from './api';
import type { ReportReason } from './types';

export async function sendReport(type: 'post' | 'comment' | 'user' | 'meetup' | 'message', id: string, reason: ReportReason) {
  try {
    const r = await api.report(type, id, reason);
    Alert.alert('Thanks for telling us', r.hidden ? 'It has been hidden while the ground admin checks it.' : 'The ground admin will check it.');
  } catch (e) {
    Alert.alert('Could not send the report', e instanceof Error ? e.message : '');
  }
}

export function confirmBlock(name: string, id: string, done?: () => void) {
  Alert.alert(`Block ${name}?`, 'They won’t see your posts, runs in your feed, or be able to comment or message you. You stop following each other.', [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Block', style: 'destructive',
      onPress: async () => {
        try { await api.block(id); done?.(); } catch (e) { Alert.alert('Could not block', e instanceof Error ? e.message : ''); }
      },
    },
  ]);
}
