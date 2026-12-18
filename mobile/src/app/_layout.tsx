// Registers the background GPS task at module scope: must happen before any screen mounts.
import '../lib/freeActivity';
import '../lib/locationTask';

import { type ErrorBoundaryProps, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { api } from '../lib/api';
import { describeError, installCrashGuard } from '../lib/crashGuard';
import { STAGE_TEXT, beginLaunch, setBusy } from '../lib/crashTrail';
import { reportCrash } from '../lib/diagnostics';
import { colors } from '../theme';
import { listenForTaps, registerForPush } from '../lib/notifications';
import { useAuth } from '../lib/store';

installCrashGuard();
// Keep the Ovalo splash on screen until we know whether the user is logged in.
SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const { ready, token, restore, setUser, logout, setPushIssue } = useAuth();

  useEffect(() => {
    beginLaunch()
      .then((prev) => {
        // Android closed the app last time (a native crash JavaScript can't catch): tell the server which phone
        if (prev) reportCrash(prev === '3d' ? '3d-app-closed' : 'boot', `Ovalo closed ${STAGE_TEXT[prev]} on the previous launch`);
      })
      .catch(() => null)
      .then(() => restore())
      .catch(() => useAuth.setState({ ready: true }));
  }, [restore]);

  useEffect(() => {
    if (!ready) return;
    SplashScreen.hideAsync().catch(() => {});
    // still alive 3 s after the first screen: startup is fine
    const t = setTimeout(() => setBusy('boot', false), 3000);
    return () => clearTimeout(t);
  }, [ready]);

  useEffect(() => {
    if (!token) return;
    api.me().then(setUser).catch((e) => {
      if (e?.status === 401) logout();
    });
    registerForPush().then(setPushIssue).catch((e) => setPushIssue(describeError(e)));
  }, [token, setUser, logout, setPushIssue]);

  useEffect(() => {
    if (!ready || !token) return;
    try {
      return listenForTaps();
    } catch (e) {
      console.warn('[ovalo] notification listener failed', e);
    }
  }, [ready, token]);

  // A navigator must be rendered from the very first frame (expo-router requirement).
  // Stack.Protected decides which screens exist: logged out -> only login, logged in -> the app.
  // No manual router.replace(): that is what used to close the app at launch.
  const loggedIn = ready && !!token;
  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{
        headerShown: false,
        headerShadowVisible: false,
        headerStyle: { backgroundColor: colors.white },
        headerTintColor: colors.ink,
        headerTitleStyle: { fontWeight: '800', color: colors.ink },
        contentStyle: { backgroundColor: colors.bg },
      }}>
        <Stack.Protected guard={loggedIn} redirectTo="/login">
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="calibrate" options={{ headerShown: true, title: 'Calibrate a track' }} />
          <Stack.Screen name="camera" options={{ presentation: 'fullScreenModal' }} />
          <Stack.Screen name="run/[id]" options={{ headerShown: true, title: 'Run details' }} />
          <Stack.Screen name="insights" options={{ headerShown: true, title: 'My insights' }} />
          <Stack.Screen name="landmarks" options={{ headerShown: true, title: 'Ground landmarks' }} />
          <Stack.Screen name="account" options={{ headerShown: true, title: 'Account' }} />
          <Stack.Screen name="compose" options={{ headerShown: true, title: 'New post', presentation: 'modal' }} />
          <Stack.Screen name="post/[id]" options={{ headerShown: true, title: 'Post' }} />
          <Stack.Screen name="notifications" options={{ headerShown: true, title: 'Notifications' }} />
          <Stack.Screen name="people" options={{ headerShown: true, title: 'Find people' }} />
          <Stack.Screen name="user/[id]" options={{ headerShown: true, title: 'Profile' }} />
          <Stack.Screen name="challenge/[id]" options={{ headerShown: true, title: 'Challenge' }} />
          <Stack.Screen name="challenge-new" options={{ headerShown: true, title: 'New challenge', presentation: 'modal' }} />
          <Stack.Screen name="meetup/[id]" options={{ headerShown: true, title: 'Meetup' }} />
          <Stack.Screen name="meetup-new" options={{ headerShown: true, title: 'Plan a meetup', presentation: 'modal' }} />
          <Stack.Screen name="ground-edit" options={{ headerShown: true, title: 'Edit the ground', gestureEnabled: false }} />
        </Stack.Protected>
        <Stack.Protected guard={!loggedIn} redirectTo="/">
          <Stack.Screen name="login" />
          <Stack.Screen name="forgot" />
        </Stack.Protected>
      </Stack>
    </>
  );
}

/** Any screen that crashes while drawing shows this instead of closing the app. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <View style={styles.err}>
      <Text style={styles.errTitle}>Something went wrong</Text>
      <Text style={styles.errHint}>Screenshot this screen and report it, then tap Try again.</Text>
      <ScrollView style={styles.errBox}>
        <Text selectable style={styles.errText}>{describeError(error)}</Text>
      </ScrollView>
      <Pressable style={styles.errBtn} onPress={retry}>
        <Text style={styles.errBtnText}>Try again</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  err: { flex: 1, backgroundColor: '#13233F', padding: 24, paddingTop: 72 },
  errTitle: { color: '#fff', fontSize: 22, fontWeight: '800' },
  errHint: { color: '#c9d3e3', marginTop: 8, marginBottom: 16 },
  errBox: { flexGrow: 0, maxHeight: 360, backgroundColor: '#0c1830', borderRadius: 12, padding: 12 },
  errText: { color: '#ffb59e', fontFamily: 'monospace', fontSize: 12 },
  errBtn: { marginTop: 20, backgroundColor: '#FF5B2E', borderRadius: 12, padding: 14, alignItems: 'center' },
  errBtnText: { color: '#fff', fontWeight: '800', fontSize: 16 },
});
