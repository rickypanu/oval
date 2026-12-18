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

### A. The backend
The app talks to **https://oval-6q42.onrender.com** (set in `mobile/app.json` → `"extra"` → `"apiUrl"`).
To use a different server, change that value and rebuild the APK.
For backend development on your laptop: `backend/run_local.bat` (Windows) or `./backend/run_local.sh`.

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
Open Ovalo, tap **Sign up**, create your account and start. (The first request after a quiet spell can take
about a minute while the free Render server wakes up.)

### D. Deploy updates of the backend to Render (free)
Push to GitHub; Render redeploys automatically (see "Deploy the backend" below).

### What works without any setup
| Feature | Works now? | Optional setup to unlock |
|---|---|---|
| Accounts: sign up / log in with username (or email) + password | ✅ | none |
| Runs, laps, live 3D, leaderboards, workouts | ✅ | none |
| Camera rep counting | ✅ (needs internet once to download the pose model) | none |
| Anti-cheat, insights, race predictions | ✅ | none |
| AI coach notes | ✅ rule-based coach | `GEMINI_API_KEY` for Gemini-written notes |
| Data kept after a server restart | ❌ in-memory database | `MONGO_URI` (MongoDB Atlas free) |
| Push notifications | ❌ off, the app says so in Profile | see "Firebase" below (20 min) |
| "Continue with Google" button | ❌ hidden | see "Firebase" below (same setup) |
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
- **Ground tab opens on the "2D map" with a yellow note**: the 3D view (OpenGL) closed the app last time,
  so it starts on the flat 2D map (no OpenGL). Live runners, runs and workouts all work. Tap "3D" to retry.
  The 2D map / 3D switch (top-left) is remembered, so on a weak phone you can simply stay on the 2D map.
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

### Accounts and login (like Instagram)
- **Sign up:** email (optional), full name, username, password. The username is checked live
  ("@ricky.panu is available ✓"). Rules: 3–30 lowercase letters, numbers, `.` and `_`.
- **Log in:** username *or* email + password. After 8 wrong passwords, that account is locked for 15 minutes.
- **Continue with Google:** shown on both screens once you set it up (below). A Google account gets a
  username automatically and can add a password later in Profile → Account, to log in both ways.
- **Profile → Account:** change name, username and password.
- Passwords are stored only as **scrypt hashes** (never readable, not even by you in MongoDB).
- On Render keep `DEV_AUTH=false` (the old name-only test login). Only turn it on for laptop testing.

### Firebase: Google sign-in + push notifications (about 20 minutes, free)
One Firebase project does both. Firebase is built on Google Cloud, so if you already made a Google Cloud project
("Ovalo") for sign-in, **add Firebase to that same project**: never make a second one.

**1. Firebase project**
- Open **console.firebase.google.com** → **Create a project** (or *Add project*).
- Already have the Google Cloud project? Choose **"Add Firebase to Google Cloud project"** (or pick it from the
  project list) and select it. Otherwise just name it "Ovalo".
- Google Analytics: not needed (turn it off) → **Create project**.

**2. Your APK's SHA-1** (the fingerprint Google uses to recognise your APK)
```
cd mobile
npx eas-cli@latest credentials -p android
```
Choose **preview** → **Keystore** → copy the **SHA1 Fingerprint** (`AB:12:CD:...`).

**3. Android app in Firebase**
- Project Overview → **Add app** → **Android** (robot icon).
- Package name: `com.rickypanu.ovalo` · Nickname: `Ovalo` · **Debug signing certificate SHA-1:** paste the SHA-1.
- **Register app** → **Download google-services.json** → put it in `mobile/` (next to `app.json`).
- Skip the "Add Firebase SDK" steps (Next → Next → Continue to console). Nothing to code.

**4. Turn on Google sign-in**
- **Build → Authentication → Get started → Sign-in method → Google → Enable**, pick your support email → **Save**.
  (This makes sure the project has a *Web client*.)
- ⚙️ **Project settings → Your apps → Ovalo (Android) → Download google-services.json again** and replace the
  file in `mobile/`. The app reads the Web client ID from it automatically.
- Copy the **Web client ID**: Authentication → Sign-in method → Google → *Web SDK configuration* → Web client ID.
  On Render → **Environment** → `GOOGLE_CLIENT_IDS` = that ID → Save.
  (If you also made a Web client in Google Cloud before, you can list both, comma-separated.)

**5. Push notifications (FCM key for Expo)**
- Firebase ⚙️ **Project settings → Service accounts → Generate new private key** → a `.json` file downloads.
  **It's secret:** don't share it, don't put it in the project or on GitHub.
- Upload it once:
  ```
  npx eas-cli@latest credentials -p android
  ```
  **preview** → **Google Service Account** → **Manage your Google Service Account Key for Push Notifications (FCM V1)**
  → **Set up** → upload that `.json`.

**6. Build the APK** (`npx eas-cli@latest build -p android --profile preview`). Now "Continue with Google" works
and Profile shows notifications as on.

| Problem | Fix |
|---|---|
| Google shows **DEVELOPER_ERROR** | the SHA-1 in step 3 isn't from this APK's keystore: Project settings → Your apps → **Add fingerprint** |
| "Google sign-in is not set up in this build" | `google-services.json` isn't in `mobile/` when building, or step 4 was skipped (no Web client) |
| Sign-in works but the server says 401 | `GOOGLE_CLIENT_IDS` on Render isn't the Web client ID from step 4 |
| Push "not set up" in Profile | `google-services.json` missing, or no EAS project id (`npx eas-cli@latest init`) |
| No notifications arrive | step 5 (FCM V1 key) not done |

`google-services.json` is **not** secret (Google designed it to ship inside apps), so it can go to GitHub.
The service-account key from step 5 **is** secret, and `.gitignore` keeps such files out.

## Your real ground from Google Earth (KML)

The server's default ground is **the PU Main Sports Ground you traced in Google Earth**
(`backend/app/geo/data/pu_ground.kmz`). It's used automatically, with no setup:

| From your file | In the app |
|---|---|
| `boundary: Sports block` | the "at the ground" area for live tracking (+ 20 m) |
| `track: Main oval` + `edge: Main oval` | the running line = middle of the path: **406 m per lap, 2.3 m wide dirt path** |
| `track: Outer track` | the outer jogging loop around the block: **about 1,140 m per lap**, laps counted separately (add `width 3` to change its 2 m width) |
| `hockey: Hockey field` | FIH markings and goals, fitted to your corners (91.6 × 55.1 m) |
| `area: ...` with `fence 2` / `wall 2` | an area with a see-through fence / solid wall around it |
| `area: Hockey stadium` (no height given) | a 1.5 m wall (add `wall 2` to its description to change) |
| `boxing: Boxing ring` (`height 1`) | a raised ring with corner posts and ropes (`roof 4` adds a roof) |
| `gate: ...` | gate frames on the boundary |

**Add more later** (courts, tree rows, footpaths, buildings, the outer track...). Name shapes `type: Name`
as in the KML guide, save the file again, then upload it to the live server:
```
cd backend
python scripts/import_kml.py Ovalo_PU_Ground.kmz --check                      # see what will be imported
python scripts/import_kml.py Ovalo_PU_Ground.kmz --server https://YOUR-APP.onrender.com --admin-key YOUR_ADMIN_KEY
```
(ADMIN_KEY is in Render → Environment.) Or replace `backend/app/geo/data/pu_ground.kmz` and push to GitHub.

Supported types: `boundary`, `track`, `edge`, `hockey`, `football`, `cricket`, `basketball`, `volleyball`, `tennis`,
`kabaddi`, `netball`, `swimming_pool`, `boxing`, `climbing`, `court`, `pitch`, `sprint` (`lanes 6`), `building`,
`stand`, `area`, `footpath`, `road`, `wall`, `fence`, `trees` (path, `spacing 6`), `tree` (point), `gate`, `light`.
Description values: `height`, `width`, `fence`, `wall`, `roof`, `lanes`, `spacing`, `surface` (e.g. `surface cement`).

**If the app still shows the old textbook oval:** your Render database has an older saved ground. Either run the
import command above, or reset to the default once:
`curl -X POST -H "X-Admin-Key: YOUR_ADMIN_KEY" https://YOUR-APP.onrender.com/ground/reset`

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
- **Tests:** 96 backend tests (including simulated noisy GPS laps on both loops), plus rep-counter
  tests on synthetic poses (`npm run test:reps` in `mobile/`).

## 1. Run the backend locally

```bash
cd backend
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python -m pytest -q                                  # 96 tests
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
Put your Render address in `mobile/app.json` → `"extra"` → `"apiUrl"` (already `https://oval-6q42.onrender.com`)
and build the APK. Everyone's app uses that server.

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
  one account per Google user. (The old name-only test login has been removed from the app.)
- **Push notifications** (Expo push service, free), with on/off switches in the Me tab:
  - *Someone starts running*: each person gets at most one of these every 20 minutes, the same runner is announced
    at most once an hour, and ghost-mode runners are never announced.
  - *Someone beats my time*: when your weekly best 400 m / 1 km / 5 km is beaten. The message shows both times.
  - Tapping a notification opens the Ground tab or the Leaderboard. Logging out removes the phone's token.
- **Run details screen** (tap any run): your route on a map of the ground, lap-time bars (fastest in green),
  200 m / 400 m / 1 km splits, and a pace-over-time chart.
- **Backend:** `GET /runs/{id}/splits`, `POST/DELETE /me/push-token`, `PATCH /me/notifications`.
  6 new tests (33 in total).

**One-time setup:** EAS project id (`npx eas-cli@latest init` in `mobile/`), then follow
**"Firebase: Google sign-in + push notifications"** near the top of this file.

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

## 3D view, live run view and the 2D map

- The 3D ground runs in a WebView (three.js, built offline into `mobile/src/lib/ground3dPage.ts` from `mobile/web3d/`
  with `npm run build:web3d`). If a phone's graphics crash, only the WebView stops: the app switches to 2D and
  sends a crash report (`GET /diag/crashes` with `X-Admin-Key` shows them).
- Runners are animated people: legs follow the step counter's cadence (or a rate from their speed), and each name
  tag shows their speed in km/h.
- **While running:** Run tab -> **Live 3D view**: a Google-Maps-style view behind you, facing the way you run, with
  speed, pace, distance, laps and time. Your position comes from the phone's GPS every second.
- The 2D map turns itself to fill a portrait screen; drag to move, pinch to zoom, double-tap to see it all.
- Map buttons (both maps): Places search (flies to a court, gate or track), compass (north up), my location (blue dot
  from the phone's GPS, shown only on your phone), whole ground, zoom in/out. Away from the ground: Directions opens
  Google Maps walking directions to the main gate.

## Edit the ground in the app (admin key)

Google Earth photos get old; the ground changes. **Me → Edit the ground (admin)** lets you fix it on the spot:

- Unlock with your `ADMIN_KEY` (the phone remembers it until you tap **Forget key**).
- **Tap** anything to select it. Small things zoom in automatically. Drag empty map to pan, pinch to zoom; the blue
  dot is you.
- **Courts, rings, gates (rectangles):** drag to move, orange dots to resize, ↻ to turn, or type exact metres.
  **Make outline** turns it into 4 corners you can drag one by one.
- **Curves (tracks, boundary, long outlines):** **Bend** is a brush: drag the line and nearby points follow smoothly
  (brush 3 / 8 / 20 / 50 m). **Corners** for shapes with few points (+ to add a corner, hold to delete one).
  **Move all** shifts the whole shape. Turn buttons rotate it.
- **Walk it with GPS (most real):** "Walk around its edge" / "Walk along it" / "Walk this track again" /
  "Walk the boundary". The server smooths the GPS wobble and fits courts to a clean rectangle when you save.
- **＋** adds anything: a new track (walk it or draw a loop), courts, buildings, walls, paths, gates, floodlights, trees.
- **Save** sends it to everyone (other phones pick it up when they open the Ground tab). **History → Undo the last save**
  goes back one save at a time (the last 40 are kept). If someone else saved in between, you're asked to reload.

API: `GET/PUT /ground/edit`, `GET /ground/history`, `POST /ground/undo`, `POST /ground/admin/check` (all `X-Admin-Key`).

## Social: feed, stories, meetups, challenges (Phase 5)

Everything here runs on the same Render server and MongoDB; nothing else to set up except Brevo for email.

- **Feed tab:** posts from people you follow (or everyone at PU). After a run, tap **Post to feed**: the draft already
  has your laps, map of the real ground and a **✓ Verified at PU ground** badge when the step counter confirmed it.
  Workouts (e.g. "52 push-ups, form 91%") can be posted the same way. Add up to 6 photos (resized on the phone to
  1080 px and stored in MongoDB, so no photo service is needed for now).
- **Reactions** ❤️ 🔥 💪 👏 (double-tap = ❤️, hold the heart for the rest), **comments with replies** and **@mentions**.
- **Stories:** a red **LIVE** ring means that person is running at the ground right now; tap it to watch them on the
  3D ground with the camera following them. Normal rings show their posts from the last 24 hours.
- **Share picture:** a 1080 × 1920 Instagram-story picture of your run drawn on the real ground, shared with the
  phone's share sheet.
- **Compete tab:** weekly leaders, **ground challenges** (most laps, fastest lap, first to X km; only unflagged runs at
  the ground count) and **meetups** (Going / Maybe, a push 30 minutes before, and a group chat).
- **Safety:** report posts, comments, people, meetups and chat messages; block someone (hides everything both ways).
  Three different reports hide a post until the admin checks it: `GET /admin/reports`, `POST /admin/reports/resolve`
  with `X-Admin-Key`.
- **Email (Brevo):** add and verify an email in Me → Account; then **Forgot your password?** on the login screen sends
  a 6-digit code. On Render add `BREVO_API_KEY`, `MAIL_FROM` (a sender verified in Brevo) and `MAIL_FROM_NAME`.
  Without a key, codes are only printed in the Render log ("DEV EMAIL").

## API overview

| Method | Path | What |
|---|---|---|
| POST | `/ground/import-kml` · `/ground/reset` | Upload a Google Earth .kml/.kmz (admin) · back to the default ground |
| POST | `/auth/signup`, `/auth/login` | Create an account / log in with username or email + password |
| GET | `/auth/username-available?username=` | Live username check for the sign-up screen |
| POST | `/auth/google`, `/auth/dev` | Google sign-in (ID token), name-only test login (DEV_AUTH) |
| PATCH | `/me` · POST `/me/password` | Change name/username · change or add a password |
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
| GET | `/feed?scope=following\|everyone`, `/stories`, `/posts/{id}`, `/users/{id}/posts` | feed, stories (LIVE first), posts |
| GET / POST | `/runs/{id}/post-draft`, `/workouts/{id}/post-draft`, `/posts`, `/photos` | auto-made drafts, create a post, upload a photo |
| POST | `/posts/{id}/react`, `/posts/{id}/comments` · DELETE `/comments/{id}` | reactions, comments and replies |
| GET / POST | `/users?q=`, `/users/{id}`, `/users/{id}/follow`, `/users/{id}/block`, `/reports` | people, follow, block, report |
| GET / POST | `/notifications`, `/notifications/read` | in-app notification list |
| GET / POST | `/meetups`, `/meetups/{id}/rsvp`, `/meetups/{id}/messages` | meetups, RSVP, group chat |
| GET / POST | `/challenges`, `/challenges/{id}/join` | ground challenges and standings |
| POST | `/me/email`, `/me/email/verify`, `/auth/forgot`, `/auth/reset` | email verification and password reset (Brevo) |

## Map, places and walk / run / cycle (v8)

- The Ground tab is a real map (OpenStreetMap vector tiles from OpenFreeMap, no key) with 3D buildings; your ground is drawn on top.
- Places: Panjab University Sector 14 and 25 come from OpenStreetMap (`GET /places/pu`, cached a week in Mongo; `POST /places/pu/refresh` with the admin key). Chandigarh search uses Photon from the phone.
- Run tab, Anywhere: run, walk or cycle anywhere (`POST /activities`; the server re-measures distance and checks speed).
  Leaderboards `act_run`, `act_walk`, `act_cycle` are separate from the ground boards.

### Satellite, battery, Chandigarh (v9)

- Satellite button on the map controls: Esri World Imagery photos under the place names and your ground (street map is the default).
- "Show my battery" (Me tab, Privacy, off by default): while you run on the ground, others on the live ground see your battery % (⚡ when charging). The app sends it with the GPS points and the server publishes it only for users who turned it on.
- Search sheet lists popular Chandigarh places and "Whole Chandigarh". The street map itself covers the whole world, so Chandigarh is all there.
- The bundled ground is the new `Ovalo_PU_Ground1.kmz` (`backend/app/geo/data/pu_ground.kmz`).

## Next phases

- **Phase 2:** done (see above).
- **Phase 3:** done (see above).
- **Phase 4:** done (see above).
- **Phase 5 (social):** done (see above).
- **Next ideas:** train a small model on real Ovalo data (once there are a few hundred runs) to replace the
  hand-set anti-cheat thresholds, add weekly training plans from the predictor, and add club/class challenges.
