/**
 * In a release APK, an uncaught JavaScript error closes the app with no message.
 * This shows the error in a dialog instead (and keeps the app open), so the
 * problem can be screenshotted and fixed. In development the usual red screen still appears.
 */
import { Alert } from 'react-native';

type Handler = (error: unknown, isFatal?: boolean) => void;
type ErrorUtilsT = { getGlobalHandler(): Handler; setGlobalHandler(h: Handler): void };

let installed = false;
let showing = false;

export function describeError(error: unknown): string {
  if (error instanceof Error) {
    const where = (error.stack ?? '').split('\n').slice(1, 4).join('\n');
    return `${error.name}: ${error.message}${where ? `\n\n${where}` : ''}`;
  }
  return String(error);
}

export function installCrashGuard(): void {
  const EU = (globalThis as { ErrorUtils?: ErrorUtilsT }).ErrorUtils;
  if (installed || !EU) return;
  installed = true;
  const previous = EU.getGlobalHandler();
  EU.setGlobalHandler((error, isFatal) => {
    if (__DEV__) {
      previous(error, isFatal);
      return;
    }
    console.error('[ovalo] uncaught error', error);
    if (showing) return;
    showing = true;
    Alert.alert(
      'Ovalo hit an error',
      `${describeError(error)}\n\nPlease screenshot this and report it.`,
      [{ text: 'OK', onPress: () => { showing = false; } }],
      { cancelable: true, onDismiss: () => { showing = false; } },
    );
  });
}
