export type User = {
  id: string;
  name: string;
  username: string | null;
  email: string | null;
  email_verified?: boolean;
  has_password: boolean;
  avatar_color: string;
  privacy: { show_live: boolean; show_battery?: boolean };
  notify: { ground_activity: boolean; competition: boolean; social?: boolean };
  google: boolean;
};

export type Track = {
  id: string;
  name: string;
  kind: 'stadium' | 'polyline';
  length_m: number;
  lanes?: number;             // 8 on an athletics track, 1 on a running path
  width_m?: number;           // width of the running surface
  surface?: TrackSurface | null;
  points: [number, number][]; // local metres: x along the main oval's long axis, y across
};

export type TrackSurface = 'grass' | 'synthetic' | 'cinder' | 'dirt';

export type LandmarkLocal = {
  id: string;
  kind: string;
  name: string;
  surface: string | null;
  x: number;
  y: number;
  angle_deg: number;
  length_m: number | null;
  width_m: number | null;
  height_m: number | null;
  polygon?: [number, number][];
  points?: [number, number][];
  line?: [number, number][];  // footpaths, roads, walls, fences
  fence_m?: number;           // see-through fence around an area
  wall_m?: number;            // solid wall around an area
  roof_m?: number;            // roofed (e.g. covered boxing ring)
  lanes?: number;             // sprint lanes
};

export type SatelliteInfo =
  | { available: false }
  | { available: true; url: string; attribution: string; x: number; y: number; width_m: number; height_m: number; angle_deg: number };

export type GroundInfo = {
  name: string;
  origin: { lat: number; lng: number };
  angle_deg: number;
  buffer_m: number;
  calibrated: boolean;
  version?: number;           // +1 every time the ground is edited
  tracks: Track[];
  boundary: [number, number][];
  track_surface: TrackSurface;
  landmarks: LandmarkLocal[];
};

export type LiveRunner = {
  id: string;
  run_id: string;
  name: string;
  lane: number;
  status: 'on_track' | 'on_field';
  track_id: string | null;
  x: number;
  y: number;
  s: number | null;
  laps: number;
  distance_m: number;
  pace_s_per_km: number | null;
  battery_pct?: number | null;     // only when this runner chose to share it
  charging?: boolean | null;
};

export type RunSnapshot = {
  status: 'waiting' | 'on_track' | 'on_field' | 'outside';
  track_id: string | null;
  distance_m: number;
  laps: number;
  last_lap_s: number | null;
  speed_ms: number;
  pace_s_per_km: number | null;
  duration_s: number;
  cadence_spm?: number | null;
};

export type Verification = {
  verdict: 'verified' | 'gps_only' | 'flagged';
  trust: number;
  flags: string[];
  warnings: string[];
  reasons: string[];
  avg_cadence_spm: number | null;
  motion_coverage: number;
};

export type Lap = { n: number; track_id: string; time_s: number };

export type Run = {
  id: string;
  user_id?: string;
  status: 'active' | 'done';
  started_at: string;
  distance_m?: number;
  duration_s?: number;
  avg_pace_s_per_km?: number | null;
  laps?: Lap[];
  best_400m_s?: number | null;
  best_1k_s?: number | null;
  flags?: string[];
  new_prs?: string[];
  verification?: Verification;
  review?: { decision: 'clear' | 'confirm'; note: string };
};

export type Workout = {
  id: string;
  name: string;
  type: string;
  reps: number | null;
  sets: number | null;
  duration_min: number | null;
  source: 'manual' | 'camera';
  created_at: string;
  form_score?: number | null;
};

export type CoachNote = { text: string; source: 'gemini' | 'rules'; model: string | null; created_at: string };

export type Prediction = {
  distance_m: number; time_s: number; low_s: number; high_s: number; pace_s_per_km: number;
  from_distance_m: number; confidence: 'high' | 'medium' | 'low';
};

export type Insights = {
  prediction: { method: 'personal' | 'riegel' | null; exponent: number | null; predictions: Prediction[] };
  best_efforts: { distance_m: number; time_s: number; run_id: string }[];
  fitness: {
    weekly: { weeks_ago: number; vdot: number }[];
    current_vdot: number | null;
    trend: { per_month: number | null; direction: 'improving' | 'declining' | 'steady' | 'not_enough_data' };
  };
  totals: { week_m: number; month_m: number; runs_month: number };
  form: { type: string; sessions: number; reps: number; avg_form: number; last_form: number | null }[];
};

export type Split = { n: number; distance_m: number; time_s: number; pace_s_per_km: number; partial?: boolean };
export type PacePoint = { t_s: number; distance_m: number; pace_s_per_km: number | null };
export type RunSplits = {
  run_id: string;
  split_m: number;
  laps: Lap[];
  splits: Split[];
  pace: PacePoint[];
  path: [number, number][];
};

export type BoardRow = { rank: number; user_id: string; name: string; value: number; verified?: boolean };

// ---------------------------------------------------------------- social
export type UserCard = { id: string; name: string; username: string | null; avatar_color: string };
export type ReactionType = 'like' | 'fire' | 'strong' | 'clap';
export type ReactionCounts = Record<ReactionType, number>;

export type RunPostSnapshot = {
  distance_m: number;
  duration_s: number;
  avg_pace_s_per_km: number | null;
  laps: number;
  laps_by_track: { track_id: string; name: string; laps: number }[];
  best_lap_s: number | null;
  best_1k_s: number | null;
  path: [number, number][];
  verdict: string;
  started_at: string | null;
};
export type WorkoutSnapshot = {
  type: string; label: string; reps: number | null; sets: number | null; duration_min: number | null;
  form_score: number | null; source: 'manual' | 'camera';
};

export type Post = {
  id: string;
  user: UserCard | null;
  kind: 'run' | 'workout' | 'text';
  caption: string;
  snapshot: RunPostSnapshot | WorkoutSnapshot | null;
  verified: boolean;
  photo_ids: string[];
  run_id?: string | null;
  workout_id?: string | null;
  created_at: string;
  edited: boolean;
  reactions: ReactionCounts;
  total_reactions: number;
  my_reaction: ReactionType | null;
  comments: number;
  is_mine: boolean;
  hidden: boolean;
};
export type Page<T> = { items: T[]; next: string | null };
export type PostDraft = {
  kind: 'run' | 'workout'; run_id?: string; workout_id?: string; snapshot: RunPostSnapshot | WorkoutSnapshot;
  caption: string; verified: boolean; already_posted: string | null;
};
export type Comment = {
  id: string; user: UserCard | null; text: string; created_at: string; parent_id: string | null;
  can_delete: boolean; replies: Comment[];
};
export type Profile = UserCard & {
  followers: number; following: number; posts: number; runs: number; i_follow: boolean; follows_me: boolean;
  blocked_by_me: boolean; is_me: boolean; joined: string | null;
};
export type PersonRow = UserCard & { i_follow: boolean; is_me: boolean };
export type AppNotification = {
  id: string; type: string; text: string; read: boolean; created_at: string; actor: UserCard | null;
  post_id: string | null; meetup_id: string | null; challenge_id: string | null;
};
export type Story = {
  user: UserCard; live: boolean; run: { run_id: string; laps: number; distance_m: number; track_id: string | null } | null;
  items: Post[];
};

export type Meetup = {
  id: string; title: string; starts_at: string; note: string; track_id: string | null; track_name: string | null;
  target_laps: number | null; host: UserCard | null; is_host: boolean; going: UserCard[]; maybe: UserCard[];
  my_rsvp: 'going' | 'maybe' | null; cancelled: boolean; messages: number;
};
export type ChatMessage = { id: string; user: UserCard | null; text: string; created_at: string; is_mine: boolean };

export type StandingRow = { user: UserCard; value: number; display: string; finished: boolean; finished_at: string | null; rank: number };
export type Challenge = {
  id: string; title: string; kind: 'most_laps' | 'fastest_lap' | 'first_to_distance'; kind_label: string;
  track_id: string; track_name: string; starts_at: string; ends_at: string; state: 'upcoming' | 'live' | 'ended';
  target_km: number | null; builtin: boolean; creator: UserCard | null; is_creator: boolean; joined: boolean;
  participants: number; leader: StandingRow | null; me: StandingRow | null; standings?: StandingRow[];
};
export type ReportReason = 'spam' | 'harassment' | 'inappropriate' | 'fake' | 'other';

/** What you were doing on a free route (not on the ground's tracks). */
export type ActivityKind = 'run' | 'walk' | 'cycle';

export type Activity = {
  id: string;
  type: ActivityKind;
  distance_m: number;
  duration_s: number;
  moving_s: number;
  avg_speed_ms: number;
  max_speed_ms: number;
  avg_pace_s_per_km: number | null;
  flagged: boolean;
  flag_reason: string | null;
  route?: [number, number][];     // [lat, lng]
  created_at: string;
};

/** A named place inside Panjab University (from OpenStreetMap, via our server). */
export type PuPlace = { id: string; name: string; kind: string; lat: number; lng: number; area: string };
