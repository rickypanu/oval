/**
 * Page loaded inside a WebView: opens the camera, runs MediaPipe Pose
 * Landmarker (lite model, on the phone, video never leaves the device), draws
 * the skeleton and posts the 33 landmarks to React Native ~20 times a second.
 *
 * A WebView avoids native ML modules that may lag behind new Expo SDKs.
 * The model (~6 MB) and WASM are downloaded on first use, then cached by the WebView.
 */
const MP_VERSION = '1.3.0';

export function poseHtml(facing: 'user' | 'environment'): string {
  return `<!doctype html>
<html><head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>
  html,body{margin:0;height:100%;background:#000;overflow:hidden}
  video,canvas{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;${facing === 'user' ? 'transform:scaleX(-1);' : ''}}
  #msg{position:absolute;left:0;right:0;top:45%;text-align:center;color:#fff;font:16px sans-serif;padding:0 24px}
</style></head>
<body>
<video id="v" playsinline muted autoplay></video>
<canvas id="c"></canvas>
<div id="msg">Loading pose model…</div>
<script type="module">
const post = (o) => window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(o));
const msg = document.getElementById('msg');
const fail = (e) => { msg.textContent = 'Camera or model failed: ' + (e && e.message || e); post({ type: 'error', message: String(e && e.message || e) }); };
try {
  const { PoseLandmarker, FilesetResolver, DrawingUtils } =
    await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/vision_bundle.mjs');
  const files = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm');
  const make = (delegate) => PoseLandmarker.createFromOptions(files, {
    baseOptions: {
      modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
      delegate,
    },
    runningMode: 'VIDEO',
    numPoses: 1,
  });
  let pose;
  try { pose = await make('GPU'); } catch { pose = await make('CPU'); }

  const video = document.getElementById('v');
  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d');
  const draw = new DrawingUtils(ctx);
  video.srcObject = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: '${facing}', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false,
  });
  await video.play();
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  msg.textContent = '';
  post({ type: 'ready' });

  let last = 0;
  const loop = () => {
    const now = performance.now();
    if (now - last >= 50 && video.readyState >= 2) {
      last = now;
      const res = pose.detectForVideo(video, now);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const lm = res.landmarks && res.landmarks[0];
      if (lm) {
        draw.drawConnectors(lm, PoseLandmarker.POSE_CONNECTIONS, { color: '#17BEBB', lineWidth: 4 });
        draw.drawLandmarks(lm, { color: '#E4572E', radius: 3 });
      }
      post({
        type: 'pose', t: Date.now(), aspect: video.videoWidth / video.videoHeight,
        lm: lm ? lm.map((p) => [+p.x.toFixed(4), +p.y.toFixed(4), +(p.visibility ?? 0).toFixed(2)]) : null,
      });
    }
    requestAnimationFrame(loop);
  };
  loop();
} catch (e) { fail(e); }
</script>
</body></html>`;
}
