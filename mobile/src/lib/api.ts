import * as SecureStore from 'expo-secure-store';

import { apiUrl, loadServerUrl } from './config';
import type {
  Activity, ActivityKind, AppNotification, BoardRow, Challenge, ChatMessage, CoachNote, Comment, GroundInfo, Insights, Meetup, Page, PersonRow, Post,
  PostDraft, Profile, ReactionCounts, ReactionType, ReportReason, Run, RunSnapshot, RunSplits, SatelliteInfo, Story, User,
  PuPlace, UserCard, Workout,
} from './types';

export const TOKEN_KEY = 'ovalo_token';
export const ACTIVE_RUN_KEY = 'ovalo_active_run';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** FastAPI errors are a string, or a list of {loc, msg} for invalid fields: turn either into one sentence. */
function readableDetail(detail: unknown): string {
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail) && detail.length) {
    const first = detail[0] as { loc?: unknown[]; msg?: string };
    const msg = (first.msg ?? 'Invalid input').replace(/^Value error, /, '');
    const field = Array.isArray(first.loc) ? String(first.loc[first.loc.length - 1]) : '';
    return /^(String|Field|Input)/.test(msg) && field ? `${field}: ${msg}` : msg;
  }
  return JSON.stringify(detail);
}

// SecureStore works inside the background location task too (no React needed).
export async function getToken(): Promise<string | null> {
  return SecureStore.getItemAsync(TOKEN_KEY);
}

async function request<T>(path: string, init: RequestInit = {}, token?: string | null): Promise<T> {
  const t = token === undefined ? await getToken() : token;
  await loadServerUrl();   // also needed when Android starts the background GPS task with the app closed
  let res: Response;
  try {
    res = await fetch(`${apiUrl()}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(t ? { Authorization: `Bearer ${t}` } : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your internet (a sleeping Render server can take ~1 min).");
  }
  if (!res.ok) {
    let detail: unknown = res.statusText;
    try {
      detail = (await res.json()).detail ?? detail;
    } catch {
      /* not json */
    }
    throw new ApiError(res.status, readableDetail(detail));
  }
  return res.json() as Promise<T>;
}

const post = <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
  request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body), headers });

export type GpsPoint = { lat: number; lng: number; accuracy: number; ts: number; mocked?: boolean };

export const api = {
  devLogin: (name: string) => request<{ token: string; user: User }>('/auth/dev', { method: 'POST', body: JSON.stringify({ name }) }, null),
  signup: (body: { username: string; name: string; password: string; email?: string }) =>
    request<{ token: string; user: User }>('/auth/signup', { method: 'POST', body: JSON.stringify(body) }, null),
  login: (login: string, password: string) =>
    request<{ token: string; user: User }>('/auth/login', { method: 'POST', body: JSON.stringify({ login, password }) }, null),
  usernameAvailable: (username: string) =>
    request<{ available: boolean; reason: string | null }>(`/auth/username-available?username=${encodeURIComponent(username)}`, {}, null),
  updateProfile: (body: { name?: string; username?: string }) => request<User>('/me', { method: 'PATCH', body: JSON.stringify(body) }),
  changePassword: (new_password: string, current_password?: string) =>
    post<{ ok: boolean }>('/me/password', { new_password, current_password }),
  googleLogin: (idToken: string) => request<{ token: string; user: User }>('/auth/google', { method: 'POST', body: JSON.stringify({ id_token: idToken }) }, null),
  me: () => request<User>('/me'),
  setNotify: (prefs: Partial<User['notify']>) => request<User>('/me/notifications', { method: 'PATCH', body: JSON.stringify(prefs) }),
  registerPush: (token: string) => post<{ ok: boolean }>('/me/push-token', { token, platform: 'android' }),
  unregisterPush: (token: string) => request<{ ok: boolean }>('/me/push-token', { method: 'DELETE', body: JSON.stringify({ token }) }),
  setShowLive: (show_live: boolean) => request<{ ok: boolean }>('/me/privacy', { method: 'PATCH', body: JSON.stringify({ show_live }) }),
  setShowBattery: (show_battery: boolean) => request<{ ok: boolean }>('/me/privacy', { method: 'PATCH', body: JSON.stringify({ show_battery }) }),

  ground: () => request<GroundInfo>('/ground', {}, null),
  satellite: () => request<SatelliteInfo>('/ground/satellite', {}, null),
  landmarkKinds: () => request<Record<string, { length_m: number; width_m: number; height_m?: number; label: string }>>('/ground/landmark-kinds', {}, null),
  fitLandmark: (points: [number, number][], adminKey: string) =>
    post<{ lat: number; lng: number; angle_deg: number; length_m: number; width_m: number }>('/ground/landmarks/fit', { points }, { 'X-Admin-Key': adminKey }),
  addLandmark: (lm: Record<string, unknown>, adminKey: string) => post<GroundInfo>('/ground/landmarks', lm, { 'X-Admin-Key': adminKey }),
  deleteLandmark: (id: string, adminKey: string) =>
    request<GroundInfo>(`/ground/landmarks/${id}`, { method: 'DELETE', headers: { 'X-Admin-Key': adminKey } }),
  setTrackSurface: (track_surface: string, adminKey: string) =>
    request<GroundInfo>('/ground/surface', { method: 'PUT', body: JSON.stringify({ track_surface }), headers: { 'X-Admin-Key': adminKey } }),
  // ---------------------------------------------------------- ground editor (admin key)
  groundAdminCheck: (key: string) => post<{ ok: boolean; version: number }>('/ground/admin/check', undefined, { 'X-Admin-Key': key }),
  groundEditDoc: (key: string) => request<any>('/ground/edit', { headers: { 'X-Admin-Key': key } }),
  saveGroundEdit: (body: unknown, key: string) =>
    request<{ ground: GroundInfo; edit: any; note: string }>('/ground/edit', { method: 'PUT', body: JSON.stringify(body), headers: { 'X-Admin-Key': key } }),
  groundHistory: (key: string) =>
    request<{ id: string; version: number; saved_at: string; change: string }[]>('/ground/history', { headers: { 'X-Admin-Key': key } }),
  groundUndo: (key: string) => post<{ ground: GroundInfo; edit: any; undone: string }>('/ground/undo', undefined, { 'X-Admin-Key': key }),
  calibrate: (trackId: string, points: [number, number][], adminKey: string) =>
    post<GroundInfo>('/ground/calibrate', { track_id: trackId, points }, { 'X-Admin-Key': adminKey }),

  startRun: () => post<Run>('/runs/start'),
  sendPoints: (runId: string, points: GpsPoint[], motion: { ts: number; steps: number }[] = [], power?: { battery: number; charging: boolean } | null) =>
    post<RunSnapshot>(`/runs/${runId}/points`, { points, motion, ...(power ?? {}) }),
  endRun: (runId: string) => post<Run>(`/runs/${runId}/end`),
  myRuns: () => request<Run[]>('/runs/me'),
  insights: () => request<Insights>('/me/insights'),
  coach: (id: string) => request<CoachNote>(`/runs/${id}/coach`),
  regenerateCoach: (id: string) => post<CoachNote>(`/runs/${id}/coach`),
  run: (id: string) => request<Run>(`/runs/${id}`),
  splits: (id: string, splitM?: number) => request<RunSplits>(`/runs/${id}/splits${splitM ? `?split_m=${splitM}` : ''}`),

  logWorkout: (w: {
    type: string; reps?: number; sets?: number; duration_min?: number; source: 'manual' | 'camera';
    form_score?: number; rep_scores?: number[];
  }) =>
    post<Workout>('/workouts', w),
  workoutFeed: () => request<Workout[]>('/workouts/feed'),

  postActivity: (type: ActivityKind, points: { lat: number; lng: number; ts: number; accuracy: number | null; mocked: boolean }[]) =>
    post<Activity>('/activities', { type, points }),
  myActivities: () => request<Activity[]>('/activities/me'),
  puPlaces: () => request<{ count: number; items: PuPlace[] }>('/places/pu'),

  leaderboard: (metric: string, days = 7) => request<BoardRow[]>(`/leaderboards?metric=${encodeURIComponent(metric)}&days=${days}`),
  health: () => request<{ ok: boolean }>('/health', {}, null),

  // ---------------------------------------------------------- social
  searchUsers: (q: string) => request<PersonRow[]>(`/users?q=${encodeURIComponent(q)}`),
  profile: (id: string) => request<Profile>(`/users/${id}`),
  follow: (id: string) => post<{ following: boolean }>(`/users/${id}/follow`),
  unfollow: (id: string) => request<{ following: boolean }>(`/users/${id}/follow`, { method: 'DELETE' }),
  followers: (id: string) => request<PersonRow[]>(`/users/${id}/followers`),
  following: (id: string) => request<PersonRow[]>(`/users/${id}/following`),
  block: (id: string) => post<{ blocked: boolean }>(`/users/${id}/block`),
  unblock: (id: string) => request<{ blocked: boolean }>(`/users/${id}/block`, { method: 'DELETE' }),
  blocked: () => request<UserCard[]>('/me/blocked'),
  report: (target_type: 'post' | 'comment' | 'user' | 'meetup' | 'message', target_id: string, reason: ReportReason) =>
    post<{ reported: boolean; hidden: boolean }>('/reports', { target_type, target_id, reason }),
  notifications: () => request<{ items: AppNotification[]; unread: number }>('/notifications'),
  unreadCount: () => request<{ unread: number }>('/notifications/unread'),
  markRead: () => post<{ unread: number }>('/notifications/read'),

  uploadPhoto: (base64: string) => post<{ id: string }>('/photos', { data: base64 }),
  feed: (scope: 'following' | 'everyone', before?: string | null) =>
    request<Page<Post>>(`/feed?scope=${scope}${before ? `&before=${before}` : ''}`),
  userPosts: (id: string, before?: string | null) => request<Page<Post>>(`/users/${id}/posts${before ? `?before=${before}` : ''}`),
  post: (id: string) => request<Post>(`/posts/${id}`),
  runDraft: (runId: string) => request<PostDraft>(`/runs/${runId}/post-draft`),
  workoutDraft: (workoutId: string) => request<PostDraft>(`/workouts/${workoutId}/post-draft`),
  createPost: (body: { kind: 'run' | 'workout' | 'text'; run_id?: string; workout_id?: string; caption: string; photo_ids: string[] }) =>
    post<Post>('/posts', body),
  editCaption: (id: string, caption: string) => request<Post>(`/posts/${id}`, { method: 'PATCH', body: JSON.stringify({ caption }) }),
  deletePost: (id: string) => request<{ deleted: boolean }>(`/posts/${id}`, { method: 'DELETE' }),
  react: (id: string, type: ReactionType) =>
    post<{ reactions: ReactionCounts; total_reactions: number; my_reaction: ReactionType | null }>(`/posts/${id}/react`, { type }),
  reactions: (id: string) => request<{ user: UserCard; type: ReactionType }[]>(`/posts/${id}/reactions`),
  comments: (id: string) => request<Comment[]>(`/posts/${id}/comments`),
  addComment: (id: string, text: string, parent_id?: string | null) => post<Comment>(`/posts/${id}/comments`, { text, parent_id }),
  deleteComment: (id: string) => request<{ deleted: boolean }>(`/comments/${id}`, { method: 'DELETE' }),
  stories: () => request<Story[]>('/stories'),

  meetups: () => request<Meetup[]>('/meetups'),
  meetup: (id: string) => request<Meetup>(`/meetups/${id}`),
  createMeetup: (body: { title: string; starts_at: string; track_id?: string | null; target_laps?: number | null; note?: string }) =>
    post<Meetup>('/meetups', body),
  rsvp: (id: string, status: 'going' | 'maybe' | 'none') => post<Meetup>(`/meetups/${id}/rsvp`, { status }),
  cancelMeetup: (id: string) => request<{ cancelled: boolean }>(`/meetups/${id}`, { method: 'DELETE' }),
  meetupMessages: (id: string, after?: string | null) =>
    request<ChatMessage[]>(`/meetups/${id}/messages${after ? `?after=${after}` : ''}`),
  sendMeetupMessage: (id: string, text: string) => post<ChatMessage>(`/meetups/${id}/messages`, { text }),

  challenges: () => request<Challenge[]>('/challenges'),
  challenge: (id: string) => request<Challenge>(`/challenges/${id}`),
  createChallenge: (body: { title?: string; kind: Challenge['kind']; track_id: string; starts_at: string; ends_at: string; target_km?: number }) =>
    post<Challenge>('/challenges', body),
  joinChallenge: (id: string) => post<Challenge>(`/challenges/${id}/join`),
  leaveChallenge: (id: string) => request<Challenge>(`/challenges/${id}/join`, { method: 'DELETE' }),
  deleteChallenge: (id: string) => request<{ deleted: boolean }>(`/challenges/${id}`, { method: 'DELETE' }),

  // ---------------------------------------------------------- email (Brevo)
  startEmail: (email: string) => post<{ sent: boolean; email: string }>('/me/email', { email }),
  resendEmailCode: () => post<{ sent: boolean; email: string }>('/me/email/resend'),
  verifyEmail: (code: string) => post<{ verified: boolean; email: string }>('/me/email/verify', { code }),
  forgotPassword: (login: string) => request<{ ok: boolean; message: string }>('/auth/forgot', { method: 'POST', body: JSON.stringify({ login }) }, null),
  resetPassword: (login: string, code: string, new_password: string) =>
    request<{ ok: boolean; message: string }>('/auth/reset', { method: 'POST', body: JSON.stringify({ login, code, new_password }) }, null),
  liveNow: () => request<{ runners_count: number }>('/live/now', {}, null),
};
