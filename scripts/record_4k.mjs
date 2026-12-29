import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import ffmpegPath from 'ffmpeg-static';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const VIDEOS_DIR = path.join(ROOT, 'videos');
const ASSETS_DIR = path.join(ROOT, 'assets');
const DEBUG_DIR = path.join(ROOT, 'output', 'debug');
const MUSIC_PATH = path.join(ROOT, 'public', 'music.mp3');

const FPS = 60;
const DURATION = 18.1;
const TOTAL_FRAMES = Math.round(DURATION * FPS); // 1,086 frames

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

const PROFILES = {
  desktop: {
    name: 'desktop',
    label: 'Desktop (PC) 4K 60fps',
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 2, // 3840x2160 native 4K!
    isMobile: false,
    hasTouch: false,
    outMaster: path.join(VIDEOS_DIR, 'flower-portrait-desktop-4k-60fps.mp4'),
    outDemo: path.join(ASSETS_DIR, 'demo-desktop-60fps.mp4'),
    demoScale: '1920:1080',
    outGif: path.join(ASSETS_DIR, 'preview-desktop.gif'),
    gifScale: '640:-1',
    outCheck: path.join(DEBUG_DIR, 'check_4k_desktop_13s.jpg'),
  },
  mobile: {
    name: 'mobile',
    label: 'Mobile 4K 60fps',
    viewport: { width: 540, height: 960 },
    deviceScaleFactor: 4, // 2160x3840 native vertical 4K with true mobile UI proportions!
    isMobile: true,
    hasTouch: true,
    outMaster: path.join(VIDEOS_DIR, 'flower-portrait-mobile-4k-60fps.mp4'),
    outDemo: path.join(ASSETS_DIR, 'demo-mobile-60fps.mp4'),
    demoScale: '1080:1920',
    outGif: path.join(ASSETS_DIR, 'preview-mobile.gif'),
    gifScale: '340:-1',
    outCheck: path.join(DEBUG_DIR, 'check_4k_mobile_13s.jpg'),
  },
};

function startStaticServer(dir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqUrl = (req.url || '/').split('?')[0];
      const relPath = reqUrl === '/' ? 'index.html' : reqUrl.replace(/^\/+/, '');
      const fullPath = path.join(dir, relPath);
      if (!fullPath.startsWith(dir) || !fs.existsSync(fullPath)) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/?record=1` });
    });
  });
}

function findBrowser() {
  for (const p of EDGE_PATHS) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Could not find Microsoft Edge or Google Chrome executable.');
}

function runFfmpeg(args, label = 'ffmpeg') {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    p.stderr.on('data', (d) => { stderr += d.toString(); });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${label} exited ${code}:\n${stderr.slice(-1200)}`));
    });
  });
}

async function recordProfile(browser, baseUrl, profile) {
  const outW = profile.viewport.width * profile.deviceScaleFactor;
  const outH = profile.viewport.height * profile.deviceScaleFactor;
  console.log(`\n[record] Starting ${profile.label} (${outW}x${outH} @ ${FPS}fps, ${TOTAL_FRAMES} frames) -> ${profile.outMaster}`);

  const context = await browser.newContext({
    viewport: profile.viewport,
    deviceScaleFactor: profile.deviceScaleFactor,
    isMobile: profile.isMobile,
    hasTouch: profile.hasTouch,
  });
  const page = await context.newPage();
  const fatalErrors = [];

  page.on('pageerror', (e) => {
    console.error(`[${profile.name} PAGEERROR]`, e.message);
    fatalErrors.push(e.message);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') {
      const text = `${m.text()} (${m.location()?.url || 'no-url'})`;
      console.error(`[${profile.name} CONSOLE ERROR]`, text);
      fatalErrors.push(text);
    }
  });

  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.waitForFunction(
    () => (window.__REEL_READY__ === true && typeof window.setRecordTime === 'function') || Boolean(window.__REEL_ERROR__),
    { timeout: 60000 }
  );
  const initErr = await page.evaluate(() => window.__REEL_ERROR__);
  if (initErr) throw new Error(`Init error: ${initErr}`);

  const info = await page.evaluate(() => ({
    renderer: window.__WEBGL_RENDERER__,
    canvasW: document.getElementById('webgl').width,
    canvasH: document.getElementById('webgl').height,
  }));
  console.log(`[${profile.name}] WebGL: ${info.renderer} | backing buffer: ${info.canvasW}x${info.canvasH}`);

  // Start ffmpeg encoder piping JPEG q98 frames + synced public/music.mp3
  const ffArgs = [
    '-y',
    '-f', 'image2pipe',
    '-vcodec', 'mjpeg',
    '-framerate', String(FPS),
    '-i', '-',
    '-i', MUSIC_PATH,
    '-map', '0:v:0',
    '-map', '1:a:0',
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-profile:v', 'high',
    '-crf', '17',
    '-preset', 'medium',
    '-af', `apad=whole_dur=${DURATION}`,
    '-c:a', 'aac',
    '-b:a', '192k',
    '-t', String(DURATION),
    '-movflags', '+faststart',
    profile.outMaster,
  ];
  const ff = spawn(ffmpegPath, ffArgs, { stdio: ['pipe', 'ignore', 'pipe'] });
  let ffStderr = '';
  ff.stderr.on('data', (d) => { ffStderr += d.toString(); });
  let ffErr = null;
  ff.on('error', (e) => { ffErr = e; });

  const tStart = Date.now();
  for (let i = 0; i < TOTAL_FRAMES; i++) {
    if (ffErr) throw ffErr;
    const sec = i / FPS;
    await page.evaluate((s) => {
      window.setRecordTime(s);
    }, sec);
    const buf = await page.screenshot({ type: 'jpeg', quality: 98, timeout: 45000 });
    const ok = ff.stdin.write(buf);
    if (!ok) {
      await new Promise((resolve) => ff.stdin.once('drain', resolve));
    }
    if ((i + 1) % 60 === 0 || i === TOTAL_FRAMES - 1) {
      const elapsed = (Date.now() - tStart) / 1000;
      const rate = (i + 1) / Math.max(elapsed, 0.001);
      const eta = (TOTAL_FRAMES - (i + 1)) / Math.max(rate, 0.001);
      console.log(
        `[${profile.name}] ${i + 1}/${TOTAL_FRAMES} (t=${sec.toFixed(2)}s) — ${rate.toFixed(2)} fps | elapsed ${elapsed.toFixed(0)}s | ETA ${eta.toFixed(0)}s`
      );
    }
  }

  ff.stdin.end();
  const exitCode = await new Promise((resolve) => ff.on('close', resolve));
  await context.close();

  if (fatalErrors.length > 0) {
    throw new Error(`Browser errors during ${profile.name} record:\n${fatalErrors.join('\n')}`);
  }
  if (exitCode !== 0) {
    throw new Error(`ffmpeg failed (${exitCode}) on ${profile.name}:\n${ffStderr.slice(-1200)}`);
  }

  const stat = fs.statSync(profile.outMaster);
  console.log(`[${profile.name}] MASTER DONE -> ${profile.outMaster} (${(stat.size / 1048576).toFixed(2)} MB)`);

  // Extract t=13s sanity check frame from the 4K master
  await runFfmpeg([
    '-y', '-ss', '13', '-i', profile.outMaster, '-frames:v', '1', '-q:v', '2', profile.outCheck,
  ], `${profile.name}-check`);
  console.log(`[${profile.name}] CHECK FRAME -> ${profile.outCheck}`);

  // Derive GitHub-friendly 60fps Full-HD MP4 (with synced audio)
  await runFfmpeg([
    '-y', '-i', profile.outMaster,
    '-vf', `scale=${profile.demoScale}:flags=lanczos`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-crf', '22', '-preset', 'medium',
    '-c:a', 'aac', '-b:a', '128k',
    '-movflags', '+faststart',
    profile.outDemo,
  ], `${profile.name}-demo`);
  const dStat = fs.statSync(profile.outDemo);
  console.log(`[${profile.name}] DEMO 60fps DONE -> ${profile.outDemo} (${(dStat.size / 1048576).toFixed(2)} MB)`);

  // Derive crisp 2-pass palette GIF for inline README preview
  const palettePath = path.join(DEBUG_DIR, `palette_${profile.name}.png`);
  await runFfmpeg([
    '-y', '-i', profile.outMaster,
    '-vf', `fps=15,scale=${profile.gifScale}:flags=lanczos,palettegen=max_colors=128`,
    palettePath,
  ], `${profile.name}-palette`);
  await runFfmpeg([
    '-y', '-i', profile.outMaster, '-i', palettePath,
    '-lavfi', `fps=15,scale=${profile.gifScale}:flags=lanczos [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=3`,
    '-loop', '0',
    profile.outGif,
  ], `${profile.name}-gif`);
  const gStat = fs.statSync(profile.outGif);
  console.log(`[${profile.name}] GIF DONE -> ${profile.outGif} (${(gStat.size / 1048576).toFixed(2)} MB)`);
}

async function main() {
  if (!fs.existsSync(DIST)) throw new Error(`dist/ not found at ${DIST}. Run npm.cmd run build first.`);
  if (!fs.existsSync(MUSIC_PATH)) throw new Error(`public/music.mp3 not found at ${MUSIC_PATH}.`);
  if (!ffmpegPath || !fs.existsSync(ffmpegPath)) throw new Error(`ffmpeg-static missing at ${ffmpegPath}`);

  fs.mkdirSync(VIDEOS_DIR, { recursive: true });
  fs.mkdirSync(ASSETS_DIR, { recursive: true });
  fs.mkdirSync(DEBUG_DIR, { recursive: true });

  const onlyArg = process.argv.slice(2).find((a) => a.startsWith('--only='));
  const targets = onlyArg
    ? onlyArg.replace('--only=', '').split(',').map((k) => PROFILES[k.trim()]).filter(Boolean)
    : [PROFILES.desktop, PROFILES.mobile];

  if (!targets.length) throw new Error('No valid target profile (--only=desktop or --only=mobile).');

  const executablePath = findBrowser();
  const { server, url } = await startStaticServer(DIST);
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: [
      '--headless=new',
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--no-sandbox',
      '--disable-dev-shm-usage',
    ],
  });

  try {
    for (const profile of targets) {
      await recordProfile(browser, url, profile);
    }
    console.log('\n[record] ALL DONE!');
  } finally {
    await browser.close().catch(() => {});
    server.close();
  }
}

main().catch((err) => {
  console.error('RECORD_4K_FAILED:', err);
  process.exit(1);
});
