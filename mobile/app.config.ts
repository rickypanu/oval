/// <reference types="node" />
import { existsSync, readFileSync } from 'fs';
import type { ConfigContext, ExpoConfig } from 'expo/config';

// app.json holds the config. This file adds what depends on your machine:
//  - google-services.json (Firebase -> Project settings -> Your apps -> Android) turns on:
//      * push notifications on Android (Firebase Cloud Messaging)
//      * Google sign-in: its Web client ID is read from the file (unless app.json sets googleWebClientId)
//    Without the file the app still builds: push is skipped and the Google button is hidden.
//  - EAS project id can come from the EAS_PROJECT_ID env var.

const PACKAGE = 'com.rickypanu.ovalo';

type GoogleServices = {
  project_info?: { project_id?: string };
  client?: {
    client_info?: { android_client_info?: { package_name?: string } };
    oauth_client?: { client_id: string; client_type: number }[];
  }[];
};

/** Web client (client_type 3) and whether an Android client exists for our package, from google-services.json. */
function readFirebase(file: string): { webClientId?: string; androidClient: boolean; projectId?: string } | null {
  if (!existsSync(file)) return null;
  try {
    const gs = JSON.parse(readFileSync(file, 'utf8')) as GoogleServices;
    const app = gs.client?.find((c) => c.client_info?.android_client_info?.package_name === PACKAGE);
    if (!app) {
      console.warn(`[ovalo] google-services.json has no Android app with package ${PACKAGE}: add it in Firebase and download the file again.`);
    }
    const all = (gs.client ?? []).flatMap((c) => c.oauth_client ?? []);
    return {
      webClientId: all.find((o) => o.client_type === 3)?.client_id,
      androidClient: !!app?.oauth_client?.some((o) => o.client_type === 1),
      projectId: gs.project_info?.project_id,
    };
  } catch (e) {
    console.warn('[ovalo] could not read google-services.json:', e);
    return null;
  }
}

export default ({ config }: ConfigContext): ExpoConfig => {
  const firebase = readFirebase('./google-services.json');
  const extra = (config.extra ?? {}) as { eas?: { projectId?: string }; googleWebClientId?: string };
  const fromConfig = extra.eas?.projectId;
  const projectId = process.env.EAS_PROJECT_ID ?? (fromConfig && !fromConfig.startsWith('YOUR-') ? fromConfig : undefined);
  // app.json wins if you typed a Web client ID there; otherwise use the one Firebase put in google-services.json
  const googleWebClientId = (extra.googleWebClientId || '').trim() || firebase?.webClientId || '';
  if (firebase && !firebase.webClientId && !extra.googleWebClientId) {
    console.warn('[ovalo] google-services.json has no Web client: enable Google in Firebase Authentication, then download the file again.');
  }
  return {
    ...config,
    name: config.name ?? 'Ovalo',
    slug: config.slug ?? 'ovalo',
    android: { ...config.android, ...(firebase ? { googleServicesFile: './google-services.json' } : {}) },
    // only add the EAS project id when there is a real one (`eas init` writes it): a fake id breaks EAS builds
    extra: {
      ...config.extra,
      ...(projectId ? { eas: { ...(extra.eas ?? {}), projectId } } : {}),
      googleWebClientId,
      pushReady: !!firebase,
      firebaseProject: firebase?.projectId ?? null,
      firebaseAndroidClient: firebase?.androidClient ?? false,
    },
  };
};
