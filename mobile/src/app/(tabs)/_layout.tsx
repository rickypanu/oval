import { Tabs } from 'expo-router/js-tabs';
import { useEffect } from 'react';
import { AppState, type ColorValue, Text } from 'react-native';

import { useSocial } from '../../lib/socialStore';

const icon = (glyph: string) => ({ color }: { color: ColorValue }) => <Text style={{ color, fontSize: 18 }}>{glyph}</Text>;

export default function TabsLayout() {
  const { unread, refresh } = useSocial();

  // keep the Feed badge fresh: on open, when the app comes back, and every 90 s while it is open
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 90_000);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') refresh(); });
    return () => { clearInterval(t); sub.remove(); };
  }, [refresh]);

  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: '#E4572E', headerTitleStyle: { fontWeight: '700' } }}>
      <Tabs.Screen name="index" options={{ title: 'Ground', tabBarIcon: icon('◎') }} />
      <Tabs.Screen
        name="feed"
        options={{ title: 'Feed', headerShown: false, tabBarIcon: icon('▦'), tabBarBadge: unread > 0 ? (unread > 99 ? '99+' : unread) : undefined }}
      />
      <Tabs.Screen name="run" options={{ title: 'Run', tabBarIcon: icon('▶') }} />
      <Tabs.Screen name="log" options={{ title: 'Workouts', tabBarIcon: icon('✚') }} />
      <Tabs.Screen name="leaderboard" options={{ title: 'Compete', tabBarIcon: icon('★') }} />
      <Tabs.Screen name="profile" options={{ title: 'Me', tabBarIcon: icon('●') }} />
    </Tabs>
  );
}
