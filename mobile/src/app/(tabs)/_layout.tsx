import { Tabs } from 'expo-router/js-tabs';
import { useEffect } from 'react';
import { AppState, type ColorValue, StyleSheet, View } from 'react-native';

import ActivityIcon from '../../components/ui/ActivityIcon';
import Icon, { type IconName } from '../../components/ui/Icon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSocial } from '../../lib/socialStore';
import { colors, shadow } from '../../theme';

const tab = (on: IconName, off: IconName) => ({ color, focused }: { color: ColorValue; focused: boolean }) =>
  <Icon name={focused ? on : off} size={23} color={color} />;

/** The Run tab: a raised orange button in the middle of the bar. */
const runIcon = ({ focused }: { focused: boolean }) => (
  <View style={[styles.run, shadow.md, focused && styles.runOn]}>
    <ActivityIcon kind="run" size={28} color={colors.white} />
  </View>
);

export default function TabsLayout() {
  const { unread, refresh } = useSocial();
  const insets = useSafeAreaInsets();
  // leave room for Android's gesture bar / buttons so labels are never cut off
  const bottom = Math.max(insets.bottom, 8);

  // keep the Feed badge fresh: on open, when the app comes back, and every 90 s while it is open
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 90_000);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') refresh(); });
    return () => { clearInterval(t); sub.remove(); };
  }, [refresh]);

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.orange,
        tabBarInactiveTintColor: colors.faint,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '700' },
        tabBarStyle: { backgroundColor: colors.white, borderTopColor: colors.line, height: 58 + bottom, paddingTop: 6, paddingBottom: bottom },
        tabBarItemStyle: { paddingTop: 2 },
        headerStyle: { backgroundColor: colors.white },
        headerShadowVisible: false,
        headerTitleStyle: { fontWeight: '800', fontSize: 20, color: colors.ink },
        headerTitleAlign: 'left',
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Ground', headerShown: false, tabBarIcon: tab('compass', 'compass-outline') }} />
      <Tabs.Screen
        name="feed"
        options={{
          title: 'Feed', headerShown: false, tabBarIcon: tab('chatbubbles', 'chatbubbles-outline'),
          tabBarBadge: unread > 0 ? (unread > 99 ? '99+' : unread) : undefined,
          tabBarBadgeStyle: { backgroundColor: colors.red, fontSize: 10, fontWeight: '800' },
        }}
      />
      <Tabs.Screen name="run" options={{ title: 'Run', headerShown: false, tabBarIcon: runIcon, tabBarActiveTintColor: colors.orange,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '800', marginTop: 4 } }} />
      <Tabs.Screen name="leaderboard" options={{ title: 'Compete', tabBarIcon: tab('podium', 'podium-outline') }} />
      <Tabs.Screen name="profile" options={{ title: 'Me', headerShown: false, tabBarIcon: tab('person-circle', 'person-circle-outline') }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  run: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.orange, alignItems: 'center', justifyContent: 'center',
    marginTop: -22, borderWidth: 4, borderColor: colors.white },
  runOn: { backgroundColor: colors.navy },
});
