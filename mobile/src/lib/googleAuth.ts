import Constants from 'expo-constants';

type GoogleLib = typeof import('@react-native-google-signin/google-signin');

/**
 * Google sign-in. Turned on by the Google *web* client id, taken from (first found):
 *  - env var EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID
 *  - app.json  ->  "extra": { "googleWebClientId": "..." }
 *  - Firebase's google-services.json in mobile/ (read by app.config.ts at build time)
 * Without it, the Google button is simply hidden and username + password login is used.
 */
const fromExtra = (Constants.expoConfig?.extra as { googleWebClientId?: string } | undefined)?.googleWebClientId;
const WEB_CLIENT_ID = (process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || fromExtra || '').trim();

export const googleConfigured = WEB_CLIENT_ID.endsWith('.apps.googleusercontent.com');

// Loaded only when Google is used, so the login screen never breaks if the native module is missing.
let lib: GoogleLib | null = null;
function google(): GoogleLib {
  if (!lib) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      lib = require('@react-native-google-signin/google-signin') as GoogleLib;
      // The ID token's audience is the *web* client id: the backend checks it against GOOGLE_CLIENT_IDS.
      lib.GoogleSignin.configure({ webClientId: WEB_CLIENT_ID });
    } catch {
      lib = null;
      throw new Error('Google sign-in is not available in this build.');
    }
  }
  return lib;
}

/** Returns a Google ID token, null if the user cancelled, or throws with a readable message. */
export async function getGoogleIdToken(): Promise<string | null> {
  if (!googleConfigured) throw new Error('Google sign-in is not set up in this build (google-services.json missing).');
  const { GoogleSignin, isErrorWithCode, isSuccessResponse, statusCodes } = google();
  try {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    const res = await GoogleSignin.signIn();
    if (!isSuccessResponse(res)) return null;
    if (!res.data.idToken) throw new Error('Google did not return an ID token (check the web client id).');
    return res.data.idToken;
  } catch (e) {
    if (isErrorWithCode(e)) {
      if (e.code === statusCodes.SIGN_IN_CANCELLED || e.code === statusCodes.IN_PROGRESS) return null;
      if (e.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) throw new Error('Google Play services are not available.');
      // code 10 = DEVELOPER_ERROR: the Android OAuth client's package name / SHA-1 doesn't match this APK
      if (String(e.code) === '10' || /DEVELOPER_ERROR/i.test(String(e.message))) {
        throw new Error(
          'Google sign-in is not set up for this APK yet (DEVELOPER_ERROR). In Firebase -> Project settings -> ' +
            'Your apps -> Ovalo, add the SHA-1 shown by "eas credentials" (package com.rickypanu.ovalo).',
        );
      }
    }
    throw e instanceof Error ? e : new Error('Google sign-in failed');
  }
}

export async function googleSignOut(): Promise<void> {
  if (!googleConfigured) return;
  try {
    await google().GoogleSignin.signOut();
  } catch {
    /* not signed in with Google */
  }
}
