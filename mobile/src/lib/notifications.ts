import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { api } from './api';

const PUSH_TOKEN_KEY = 'ovalo_push_token';

// Show notifications as banners even while the app is open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

type Extra = { eas?: { projectId?: string }; pushReady?: boolean };

/**
 * Ask permission, get this phone's Expo push token and give it to the backend.
 * Returns a reason string when push can't be set up (shown in Profile), or null on success.
 */
export async function registerForPush(): Promise<string | null> {
  const extra = (Constants.expoConfig?.extra ?? {}) as Extra;
  const projectId = extra.eas?.projectId;
  if (!Device.isDevice) return 'Push notifications need a real phone.';
  if (!extra.pushReady) return 'Push is not set up in this build yet (google-services.json missing).';
  if (!projectId || projectId.startsWith('YOUR-')) return 'Push is not set up in this build yet (EAS project id missing).';

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Ground activity',
      importance: Notifications.AndroidImportance.HIGH,
      lightColor: '#E4572E',
    });
  }
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') return 'Notifications are turned off for Ovalo in your phone settings.';

  try {
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    await api.registerPush(token);
    await SecureStore.setItemAsync(PUSH_TOKEN_KEY, token);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : 'Could not register for push';
  }
}

/** Call on logout so the old account stops getting this phone's notifications. */
export async function unregisterPush(): Promise<void> {
  const token = await SecureStore.getItemAsync(PUSH_TOKEN_KEY);
  if (!token) return;
  try {
    await api.unregisterPush(token);
  } catch {
    /* offline: the server will move the token on the next login anyway */
  }
  await SecureStore.deleteItemAsync(PUSH_TOKEN_KEY);
}

/** Open the right screen when a notification is tapped. */
export function routeForNotification(data: Record<string, unknown> | undefined): void {
  if (!data) return;
  const str = (k: string) => (typeof data[k] === 'string' && data[k] ? (data[k] as string) : null);
  if (data.type === 'run_started') {
    const who = str('user_id');
    router.navigate(who ? { pathname: '/', params: { follow: who, t: String(Date.now()) } } : '/');
  } else if (data.type === 'overtaken') router.navigate('/leaderboard');
  else if (str('post_id')) router.push(`/post/${str('post_id')}`);
  else if (str('meetup_id')) router.push(`/meetup/${str('meetup_id')}`);
  else if (str('challenge_id')) router.push(`/challenge/${str('challenge_id')}`);
  else if (data.type === 'follow' && str('actor_id')) router.push(`/user/${str('actor_id')}`);
  else if (typeof data.type === 'string' && data.type !== '') router.push('/notifications');
}

export function listenForTaps(): () => void {
  const last = Notifications.getLastNotificationResponse();   // app opened from a notification
  if (last) {
    routeForNotification(last.notification.request.content.data);
    Notifications.clearLastNotificationResponse();   // don't re-open it on the next launch
  }
  const sub = Notifications.addNotificationResponseReceivedListener((r) =>
    routeForNotification(r.notification.request.content.data),
  );
  return () => sub.remove();
}
