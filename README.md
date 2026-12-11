# Ovalo: your ground, live

A live 3D running and workout app for the Panjab University ground: run the 400 m track or the
outer loop, see everyone on the ground in 3D, and let the camera count your reps.

```
backend/   FastAPI + MongoDB: GPS track engine, runs, live WebSocket, workouts, leaderboards
mobile/    Expo (SDK 58) Android app: 3D ground, run tracking, workout log, leaderboards
```

## Quick start: build the APK with zero setup

This build needs **no** Firebase, Google Cloud, MapTiler, Gemini, Redis or ngrok. Those are optional extras (see the table below).
The ground is already set to **PU Main Sports Ground (30.758898, 76.765662)**.

### A. Start the backend on your laptop (2 minutes)
- **Windows:** double-click `backend/run_local.bat`
- **Mac/Linux:** `./backend/run_local.sh`

It installs everything, starts the server on port 8000 and prints the address to type in the app (like `http://192.168.1.7:8000`).
The phone and laptop must be on the **same Wi-Fi**. On Windows, click **Allow** if the firewall asks about Python.

### B. Build the APK in the cloud (free, about 15 minutes, no Android Studio)
```bash
cd mobile
npm install
npx eas-cli@latest login            # free Expo account
npx eas-cli@latest init             # creates the project; if it asks, paste the id into app.json -> "extra": {"eas": {"projectId": "..."}}
npx eas-cli@latest build -p android --profile preview
```
When it finishes, it shows a link or QR code. Open it on your phone and install the APK. Android will ask you to allow "install unknown apps".

### C. Use it
1. Open Ovalo. On the login screen, tap **Server → Change**, enter the address from step A, then tap **Save & test**. It should show 🟢 connected.
2. Enter your name and start. You can change the server later (to Render, for example) **without rebuilding the APK**.

### D. Real users: deploy the backend to Render (free)
Follow "Deploy the backend" below, then put `https://YOUR-APP.onrender.com` in the app's Server field.

### What works without any setup
| Feature | Works now? | Optional setup to unlock |
|---|---|---|
| Login (name), runs, laps, live 3D, leaderboards, workouts | ✅ | none |
| Camera rep counting | ✅ (needs internet once to download the pose model) | none |
| Anti-cheat, insights, race predictions | ✅ | none |
| AI coach notes | ✅ rule-based coach | `GEMINI_API_KEY` for Gemini-written notes |
| Data kept after a server restart | ❌ in-memory database | `MONGO_URI` (MongoDB Atlas free) |
| Push notifications | ❌ off, the app says so in Profile | Firebase `google-services.json` + EAS project id |
| Google sign-in | ❌ off | see "Enable Google sign-in" |
| Satellite photo under the 3D | ❌ plain grass | `SATELLITE_TILE_URL` |
| Exact track position | ≈ close (default angle and size) | calibration walk |

### When a build fails, send me
1. The command you ran.
2. The **last 30–40 lines** of the error, or the EAS build page link (Build details → logs).
3. Your PC's OS (Windows or Mac).

### If the app closes or shows an error on the phone
The app has three safety nets:
- **"Ovalo hit an error" dialog or "Something went wrong" screen**: a JavaScript error was caught,
  and the app stays open. Screenshot the message and send it.
- **"3D view is off" on the Ground tab**: the 3D view (OpenGL) closed the app last time, so it starts
  without it. Everything else works. Tap "Try 3D again" to retry.
- **Yellow note on the login screen** ("Ovalo closed while starting last time"): a native crash during startup.

If it still closes with **no message at all**, it's a native crash. Get the Android log (one time setup, 5 min):
1. Download **Android SDK Platform-Tools** for Windows (developer.android.com/tools/releases/platform-tools)
   and unzip it, e.g. to `C:\platform-tools`.
2. On the phone: Settings → About phone → tap **Build number** 7 times → Developer options → turn on **USB debugging**.
3. Connect the phone by USB, allow the prompt, then in PowerShell:
   ```
   cd C:\platform-tools
   .\adb logcat -c
   .\adb logcat *:E > ovalo-crash.txt
   ```
4. Open Ovalo until it closes, wait 5 s, press `Ctrl + C`, and send `ovalo-crash.txt`
   (or the lines mentioning `FATAL`, `AndroidRuntime`, `ReactNativeJS` or `com.rickypanu.ovalo`).

### Enable Google sign-in (later)
1. `cd mobile && npm install @react-native-google-signin/google-signin`
2. Replace `src/lib/googleAuth.ts` with the contents of `docs/googleAuth.full.ts.txt`.
3. Add `"@react-native-google-signin/google-signin"` to `plugins` in `app.json`.
4. Do the Google Cloud steps in "Phase 2: one-time setup" below, then rebuild.

## What works in Phase 1

- **Two loops:** the standard 400 m track (IAAF dimensions) and the outer boundary track
  (its real shape is recorded once by walking it in the app's calibration screen).
- **Track engine:** filters bad GPS fixes and teleport jumps, smooths positions with a Kalman filter,
  snaps them to the nearest loop, and counts distance, laps (either direction, lap times
  interpolated to the crossing moment), pace over a 10 s window, and best 400 m / 1 km / 5 km.
- **Anti-cheat:** a 400 m lap under 45 s, or more than 30% rejected GPS, flags the run and keeps it
  off the leaderboards.
- **Live view:** only phones inside the ground or within 20 m of its boundary get runner positions.
  Everyone else sees "N people on the ground".
- **Ghost mode:** your runs still count, but you don't appear on the live view.
- **Workouts:** manual logging of any activity, with a feed and a leaderboard for each exercise.
- **Camera rep counting** for 5 exercises: push-ups, squats, sit-ups, jumping jacks and lunges (see below).
- **Tests:** 67 backend tests (including simulated noisy GPS laps on both loops), plus rep-counter
  tests on synthetic poses (`npm run test:reps` in `mobile/`).

## 1. Run the backend locally

```bash
cd backend
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python -m pytest -q                                  # 67 tests
uvicorn app.main:app --reload                        # http://localhost:8000/docs
```

With no `MONGO_URI` set, the backend uses an in-memory database, so data resets on restart.
To keep data, copy `.env.example` to `.env` and paste your MongoDB Atlas (M0, free) connection string.

Fake runners for building the 3D view without going outside:

```bash
python -m scripts.simulate_runners --api http://localhost:8000 --runners 4 --laps 2
```

## 2. Deploy the backend on Render (free, about 30 minutes)

On Render the free server **sleeps after 15 minutes without traffic and restarts when woken**. The built-in in-memory
database would be wiped each time, so **MongoDB Atlas is required on Render**. It's free.

### Step 1: MongoDB Atlas (10 minutes)
1. Sign up at **mongodb.com/atlas**, then **Create** a cluster → choose **M0 (Free)** → region **Mumbai (ap-south-1)** → Create.
2. **Database Access → Add New Database User:** a username and a strong password (letters and numbers only, so you don't have to escape special characters). Role: *Read and write to any database*.
3. **Network Access → Add IP Address → Allow access from anywhere (`0.0.0.0/0`)**. Render's IP addresses change, so this is needed.
4. **Clusters → Connect → Drivers → Python:** copy the connection string, replace `<password>` with your password and keep it ready.
   It looks like `mongodb+srv://ricky:PASSWORD@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority`

### Step 2: Put the code on GitHub (5 minutes)
1. Create a **new private repository** on GitHub, e.g. `ovalo`.
2. Upload the **contents** of the `ovalo` folder (so `render.yaml`, `backend/` and `mobile/` are at the top level). From a terminal:
   ```bash
   cd ovalo
   git init && git add . && git commit -m "Ovalo"
   git branch -M main
   git remote add origin https://github.com/YOUR-USERNAME/ovalo.git
   git push -u origin main
   ```
   (`node_modules` and `.venv` are git-ignored. Don't upload them.)

### Step 3: Create the service on Render (10 minutes)
1. Sign up at **render.com** with your GitHub account.
2. **New → Blueprint →** pick the `ovalo` repo. Render finds `render.yaml` at the top of the repo.
3. It asks for **MONGO_URI**: paste the Atlas string from Step 1. `JWT_SECRET` and `ADMIN_KEY` are generated for you.
4. Click **Apply** and wait for the build (3–5 minutes). The service page then shows a URL like `https://ovalo-api.onrender.com`.
5. Check it: open `https://ovalo-api.onrender.com/health` in your browser. It should show `{"ok":true}`.
   `…/docs` shows all the API endpoints.
6. Note your admin key: service → **Environment** → `ADMIN_KEY` (click the eye icon). You need it for calibration and landmarks in the app.

<details><summary>No Blueprint? Create it by hand instead</summary>

New → **Web Service** → connect the repo → set:
- **Root Directory:** `backend`
- **Runtime:** Python 3
- **Build Command:** `pip install -r requirements.txt`
- **Start Command:** `uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1`
- **Instance Type:** Free
- **Environment:** `PYTHON_VERSION=3.12.8`, `MONGO_URI=…`, `JWT_SECRET=` (any long random text),
  `ADMIN_KEY=` (another long random text), `DEV_AUTH=true`
- **Health Check Path** (Advanced): `/health`
</details>

### Step 4: Keep it awake (5 minutes, free)
Sign up at **cron-job.org** → Create cronjob → URL `https://ovalo-api.onrender.com/health` → every **10 minutes** → Save.
Without this, the first request after a quiet spell takes about a minute while the server wakes up.

### Step 5: Point the app at Render
In the app: login screen → **Server → Change** → `https://ovalo-api.onrender.com` → **Save & test** → 🟢.
No rebuild is needed. Everyone using the app enters the same address.

### Updating later
Push to GitHub (`git add . && git commit -m "update" && git push`) and Render redeploys automatically.

## 3. Run the app

The easiest way is the cloud APK build in the Quick start (section B). If you have Android Studio, you can also build locally:

```bash
cd mobile
npm install                # .npmrc sets legacy-peer-deps
npx expo run:android       # builds and installs a debug APK on a USB-connected phone
```

- Background location and camera counting don't work in Expo Go, so use `expo run:android` or an EAS build.
- The server address is set **inside the app** (login screen → Server), so no `.env` or rebuild is needed.
  Plain `http://` to your laptop on the same Wi-Fi is allowed in this build, so ngrok isn't needed.
  For real users, use the https Render address.

## 4. First day at the ground: calibration (about 15 minutes)

The default ground position is a **placeholder**. Do this once:

1. App → Me → *Admin: calibrate a track* → **400 m track** → enter `ADMIN_KEY` → walk one lap along lane 1 → *Finish & upload*.
   The server fits the track's centre and angle.
2. Same screen → **Outer boundary** → walk the full outer path → upload. The server stores its real shape and length.
3. Open the Ground tab. The track should now sit exactly where you are standing.

## Phase 2: Google sign-in, push notifications, run details

**What's new**
- **Google sign-in:** "Continue with Google" on the login screen. The backend verifies the ID token and keeps
  one account per Google user. The name-only test login stays until you set `EXPO_PUBLIC_DEV_LOGIN=false`.
- **Push notifications** (Expo push service, free), with on/off switches in the Me tab:
  - *Someone starts running*: each person gets at most one of these every 20 minutes, the same runner is announced
    at most once an hour, and ghost-mode runners are never announced.
  - *Someone beats my time*: when your weekly best 400 m / 1 km / 5 km is beaten. The message shows both times.
  - Tapping a notification opens the Ground tab or the Leaderboard. Logging out removes the phone's token.
- **Run details screen** (tap any run): your route on a map of the ground, lap-time bars (fastest in green),
  200 m / 400 m / 1 km splits, and a pace-over-time chart.
- **Backend:** `GET /runs/{id}/splits`, `POST/DELETE /me/push-token`, `PATCH /me/notifications`.
  6 new tests (33 in total).

**One-time setup (about 30 minutes)**

1. **EAS project:** in `mobile/`, run `npx eas-cli@latest init`. It writes your project id into the config.
   Or set `EAS_PROJECT_ID`, or paste the id into `app.json` → `extra.eas.projectId`.
2. **Firebase (needed for Android push):** create a Firebase project, add an Android app with package
   `com.rickypanu.ovalo`, download **google-services.json** and put it in `mobile/`. The build picks it up
   automatically (see `app.config.ts`). Until then the app still builds, and Profile shows "push not set up".
3. **FCM key for Expo:** in Firebase, create a service-account key (FCM V1), then upload it with
   `npx eas-cli@latest credentials` → Android → Google Service Account → push notifications.
4. **Google sign-in:** in Google Cloud (the same project as Firebase works), create two OAuth clients:
   - *Web application*: put its client id in `mobile/.env` (`EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`) and in the backend's `GOOGLE_CLIENT_IDS`.
   - *Android*: package `com.rickypanu.ovalo` plus the **SHA-1** of your signing key
     (`npx eas-cli@latest credentials` shows it for EAS builds; add your debug key's SHA-1 too for `expo run:android`).
5. Rebuild the app (`eas build -p android --profile preview`). Push and Google sign-in need a real build, not Expo Go.

## Phase 3: anti-cheat and scaling to more users

**Run verification** (`backend/app/engine/anti_cheat.py`). When a run ends it is recomputed from the stored
data and checked:

| Check | Signal | Result |
|---|---|---|
| Fake GPS | Android marks every location from a mock-location app | flagged |
| Impossible lap | 400 m lap under 45 s | flagged |
| Superhuman pace | faster than 7 m/s for 2 minutes | flagged |
| Cycling / vehicle | running speed but under 60 steps/min for >25% of the time | flagged |
| Impossible strides | speed ÷ cadence > 2.8 m for >25% of the time | flagged |
| Bad GPS | over 30% of fixes rejected | flagged |
| No / little step data | app was in the background | "GPS only" (still counts) |

- Each run gets a verdict: **verified ✓** (steps agree with GPS for at least half of the running time),
  **GPS only**, or **flagged** (kept off the leaderboards). It also gets a trust score from 0 to 100 and plain-English reasons.
  The runner sees all of this on the Run and Run details screens.
- **Step counter:** the app sends cumulative steps with each GPS batch. Android only reports steps while the app is
  open, so **Verified mode** (on by default) keeps the screen on during a run. Live cadence appears on the Run screen.
- **Admin review:** `GET /admin/runs` lists flagged runs. `POST /admin/runs/{id}/review` with
  `{"decision": "clear" | "confirm"}` either restores a false alarm (its personal records then count) or confirms it.
  Both need the `X-Admin-Key` header.
- Leaderboards show ✓ next to verified results.

**Scaling to several workers** (`backend/app/live/backends.py`)
- With no `REDIS_URL`, everything stays in memory in one process. That's fine for the free Render instance.
- Set `REDIS_URL` (Upstash has a free Redis) and you can run `--workers 4`, or several servers:
  - Live runner state is saved to Redis after every batch, so any worker can take the next batch.
  - A per-run lock stops two workers from updating the same run at once.
  - Each worker's live view reads the shared board in Redis.
  - Notification throttles are shared, so nobody gets duplicates.
  - After a calibration, every worker reloads the ground within about 10 seconds.
- Saved results never depend on live state: they're always replayed from MongoDB.
  If live state is lost (restart or expiry), it's rebuilt from MongoDB on the next batch.
- Tests run two or three "workers" against one fake Redis and check that their lap and distance results match a single tracker exactly.

**Tests:** 48 backend tests (anti-cheat scenarios: runner, cyclist, long strides, fake GPS,
superhuman pace, walker; Redis multi-worker; admin review).

## Real ground: satellite photo, landmarks, true track surface

The 3D ground is only as exact as its data. Use three layers together:

1. **Calibration (exact track position):** walk lane 1 of the 400 m track and the outer path once (see "First day at the ground").
2. **Satellite photo under the 3D scene:** the backend downloads map tiles once, stitches them, crops them to the
   ground, caches the result in MongoDB and serves `/ground/satellite.jpg`. The app drapes it under the tracks, so the real grass, paths,
   buildings and pitches appear exactly where they are. You can switch between "Satellite" and "3D model" on the Ground tab.
   - Set `SATELLITE_TILE_URL` to an XYZ tile template **you are allowed to use**, with your key, for example a
     MapTiler or Mapbox satellite tiles URL containing `{z}/{x}/{y}`. Also set `SATELLITE_ATTRIBUTION`, which is shown in the app.
     Check the provider's terms for app use. `SATELLITE_ZOOM=18` gives about 0.5 m per pixel.
3. **Landmarks (3D models to official sizes):** hockey turf (FIH 91.4 × 55 m, with 23 m lines, shooting circles and goals),
   football (FIFA lines, goals), cricket (boundary, 30-yard circle, pitch, stumps), basketball (FIBA keys, 3-point arcs,
   hoops), volleyball (net), tennis (singles/doubles lines, net), kabaddi, netball, swimming pool (lanes),
   buildings (rectangle or exact outline, extruded), spectator stands, gates and trees.
   - **Admin → Landmarks & track surface** in the app:
     - *Walk around it*: walk the boundary lines once. The server fits the rectangle, re-estimating each side
       from the points walked along it, so ±2 m GPS noise averages out (tests: within about 1.5 m and 1.5°).
     - *I'm at its centre*: uses the standard size, then nudge (1 m) and rotate (2°) it over the satellite photo.
   - **OpenStreetMap import:** run `python -m scripts.import_osm --api https://YOUR-APP --admin-key KEY --dry-run`, then run it
     without `--dry-run`. It imports the pitches, pools, buildings and trees that OSM already has. Check them afterwards.
   - **Track surface:** grass (the PU default), synthetic or cinder. This changes the 3D track colour.

Endpoints: `GET /ground/satellite`, `GET /ground/satellite.jpg`, `GET /ground/landmark-kinds`,
`POST /ground/landmarks/fit`, `POST /ground/landmarks`, `POST /ground/landmarks/bulk`, `DELETE /ground/landmarks/{id}`,
`PUT /ground/surface` (all writes need `X-Admin-Key`). 7 new tests.

## Phase 4: ML features

**Race-time predictor** (`backend/app/ml/predictor.py`)
- Every run stores its **best efforts** (fastest 400 m, 800 m, 1 km, 1600 m, 3 km, 5 km and 10 km inside the run).
- A personal fatigue curve, `time = a · distance^b`, is fitted by recency-weighted least squares on
  log-time vs log-distance over the last 90 days. Efforts from 30 days ago count half as much.
  An average runner has b ≈ 1.06 (Riegel). Sprinters fade more (higher b), endurance runners less.
- Predictions cover 400 m to the half marathon. Each comes with a low–high range and a confidence level,
  which drop the further it extrapolates and the worse the curve fits. With only one distance it falls back to Riegel.

**Fitness trend:** Jack Daniels' **VDOT** (a VO2max estimate) is computed from efforts of 1 km or more.
It takes the best value per week, then fits a linear trend ("+0.8 per month, improving").

**AI coach** (`backend/app/ml/coach.py`)
- When a run ends, the server computes plain facts: pace drift between halves, split variation,
  lap range, cadence, personal bests, load compared with the last 30 days, and the predicted 5 km.
- **Gemini** writes 3–4 sentences from those facts, including one specific tip. The prompt allows only the given numbers
  and no medical advice. No GPS or other users' data is sent.
- Without `GEMINI_API_KEY`, or if the call fails, a **rule-based coach** writes the note from the same facts,
  so every run always gets one. The note is saved on the run and shown on Run details, where you can ask for a new one.
- Set `GEMINI_MODEL` to any model your key lists under `GET https://generativelanguage.googleapis.com/v1beta/models`
  that supports `generateContent`.

**Rep form scores** (`mobile/src/lib/reps/counter.ts`)
- Every counted rep gets a 0–100 score from what the joints did: depth 50%, lockout at the top 25%,
  tempo 15%, and for push-ups a straight body line 10%. It also gets a tip for its weakest part
  ("Chest lower", "Stand fully up", "Slow down", "Keep hips in line").
- The camera screen shows each rep's score live. The workout saves the average and every rep's score.
- **Insights screen** (Me → My insights): race predictions, VDOT trend chart, weekly/monthly distance and form scores per exercise.

**Endpoints:** `GET /me/insights`, `GET /runs/{id}/coach` (`POST` to rewrite it). Workouts accept `form_score` and `rep_scores` for camera reps.

**Tests:** 59 backend tests. The predictor recovers a known fatigue exponent, VDOT matches Daniels' tables,
recent efforts outweigh old ones, the coach falls back when the LLM fails, and nothing location-related reaches the LLM.
Rep tests check that textbook reps score ≥ 85, that shallow or rushed reps score lower, and that the right tip appears.

## Camera rep counting

`mobile/src/lib/reps/` holds the rep counter.

- **Pose:** MediaPipe Pose Landmarker (lite) runs **on the phone** inside a WebView and gives 33 body points
  about 20 times per second. Video never leaves the device. The model (~6 MB) downloads on first use.
- **Counting (`counter.ts`):** joint angles decide whether each frame is a *start* or a *peak* position:
  | Exercise | Camera | Start → peak |
  |---|---|---|
  | Push-ups | side-on, phone on floor | elbow > 150° → < 95°, body kept straight (hip angle > 145°) |
  | Squats | side-on | knee > 160° → < 100° |
  | Sit-ups | side-on, knees bent | hip > 120° → < 70° |
  | Jumping jacks | facing the phone | arms down + feet together → arms > 125° + feet > 1.8× hip width |
  | Lunges | side-on | both knees > 160° → front < 105° and back < 135° |
- **No false counts:** a gap between the two thresholds, a 2-frame debounce and a minimum time per rep
  stop jitter from being counted. Half reps aren't counted and show a hint ("Go lower: elbows to 90°").
- **Saving:** reps are saved as `source: "camera"`. The backend accepts camera reps only for these 5 exercises.

## API overview

| Method | Path | What |
|---|---|---|
| POST | `/auth/google`, `/auth/dev` | Google sign-in (ID token), name-only test login |
| GET / PATCH | `/me`, `/me/privacy`, `/me/notifications` | profile, ghost mode, notification switches |
| POST / DELETE | `/me/push-token` | register / remove this phone's Expo push token |
| GET | `/ground` | track polylines (local metres), boundary, calibration status |
| POST | `/ground/calibrate` | admin: upload a walked loop (`X-Admin-Key`) |
| POST | `/runs/start`, `/runs/{id}/points`, `/runs/{id}/end` | run lifecycle; points in batches |
| GET | `/runs/me`, `/runs/{id}`, `/runs/{id}/splits?split_m=200` | history, splits + pace series + route |
| POST / GET | `/workouts`, `/workouts/feed`, `/workouts/me` | workout log |
| GET | `/leaderboards?metric=best_400m\|best_1k\|best_5k\|distance\|pushups&days=7` | rankings |
| GET | `/live/now` | public count of people on the ground |
| GET / POST | `/admin/runs`, `/admin/runs/{id}/review` | admin: flagged-run queue, clear or confirm (`X-Admin-Key`) |
| WS | `/ws/live?token=…` | send `viewer_location`, receive `positions` (1 Hz) or `locked` |

## Next phases

- **Phase 2:** done (see above).
- **Phase 3:** done (see above).
- **Phase 4:** done (see above).
- **Next ideas:** train a small model on real Ovalo data (once there are a few hundred runs) to replace the
  hand-set anti-cheat thresholds, add weekly training plans from the predictor, and add club/class challenges.
