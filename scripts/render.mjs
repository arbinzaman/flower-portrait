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
const STILLS_DIR = path.join(ROOT, 'output', 'stills');
const OUT_MP4 = path.join(ROOT, 'reel.mp4');

const WIDTH = 1080;
const HEIGHT = 1920;
const FPS = 30;
const DURATION = 18.1;
const TOTAL_FRAMES = Math.round(DURATION * FPS); // EXACTLY 543 frames = 18.100s!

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
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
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
      resolve({ server, url: `http://127.0.0.1:${addr.port}/?capture=1` });
    });
  });
}

function findBrowser() {
  for (const p of EDGE_PATHS) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Could not find Microsoft Edge or Google Chrome executable.');
}

async function launchBrowserWithFallback(executablePath) {
  const attempts = [
    {
      label: 'ANGLE D3D11 GPU',
      args: [
        '--headless=new',
        '--use-gl=angle',
        '--use-angle=d3d11',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        '--no-sandbox',
        '--disable-dev-shm-usage',
      ],
    },
    {
      label: 'ANGLE SwiftShader WebGL',
      args: [
        '--headless=new',
        '--use-gl=angle',
        '--use-angle=swiftshader-webgl',
        '--enable-unsafe-swiftshader',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        '--no-sandbox',
        '--disable-dev-shm-usage',
      ],
    },
  ];

  for (const cfg of attempts) {
    let browser;
    try {
      browser = await chromium.launch({
        executablePath,
        headless: true,
        args: cfg.args,
      });
      return { browser, label: cfg.label };
    } catch (err) {
      console.warn(`[browser] Failed ${cfg.label}: ${err.message}`);
      if (browser) await browser.close().catch(() => {});
    }
  }
  throw new Error('Unable to launch headless browser with WebGL.');
}

async function waitForReady(page) {
  await page.waitForFunction(
    () => window.__REEL_READY__ === true || Boolean(window.__REEL_ERROR__),
    { timeout: 60000 }
  );
  const initErr = await page.evaluate(() => window.__REEL_ERROR__);
  if (initErr) {
    throw new Error(`Scene initialization error:\n${initErr}`);
  }
  const info = await page.evaluate(() => ({
    renderer: window.__WEBGL_RENDERER__,
    meta: window.__REEL_META__,
  }));
  console.log('[webgl] Active renderer:', info.renderer);
  console.log('[meta]', JSON.stringify(info.meta));
}

async function main() {
  const args = process.argv.slice(2);
  const isStills = args.includes('--stills');
  const isVideo = args.includes('--video');
  const timesArg = args.find((a) => a.startsWith('--times='));

  if (!isStills && !isVideo) {
    console.log('Usage: node scripts/render.mjs [--stills [--times=0,4,9,13,17]] [--video]');
    process.exit(1);
  }

  if (!fs.existsSync(DIST)) {
    throw new Error(`dist/ not found at ${DIST}. Run npm.cmd run build first.`);
  }

  const executablePath = findBrowser();
  const { server, url } = await startStaticServer(DIST);
  const { browser, label } = await launchBrowserWithFallback(executablePath);
  console.log(`[browser] Launched ${executablePath} (${label})`);

  const fatalErrors = [];
  try {
    const context = await browser.newContext({
      viewport: { width: WIDTH, height: HEIGHT },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();

    page.on('pageerror', (err) => {
      console.error('[PAGEERROR]', err.message);
      fatalErrors.push(err.message);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = `${msg.text()} (${msg.location()?.url || 'no-url'})`;
        console.error('[CONSOLE ERROR]', text);
        fatalErrors.push(text);
      }
    });

    await page.goto(url, { waitUntil: 'networkidle' });
    await waitForReady(page);

    if (fatalErrors.length > 0) {
      throw new Error(`Browser reported errors during load:\n${fatalErrors.join('\n')}`);
    }

    if (isStills) {
      fs.mkdirSync(STILLS_DIR, { recursive: true });
      const times = timesArg
        ? timesArg.replace('--times=', '').split(',').map((s) => Number(s.trim()))
        : [0, 4, 9, 13, 17];

      for (const t of times) {
        await page.evaluate(async (sec) => {
          window.setReelTime(sec);
          // Let compositor flush two micro-frames
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        }, t);
        const tag = String(t).replace('.', 'p').padStart(2, '0');
        const outPath = path.join(STILLS_DIR, `frame_${tag}s.png`);
        await page.screenshot({ path: outPath, type: 'png', timeout: 30000 });
        console.log(`[still] t=${t}s -> ${outPath}`);
      }
    }

    if (isVideo) {
      if (!ffmpegPath || !fs.existsSync(ffmpegPath)) {
        throw new Error(`ffmpeg-static binary missing at ${ffmpegPath}`);
      }
      console.log(`[video] Rendering ${TOTAL_FRAMES} frames (${WIDTH}x${HEIGHT} @ ${FPS}fps = ${DURATION}s) -> ${OUT_MP4}`);
      const ffArgs = [
        '-y',
        '-f', 'image2pipe',
        '-vcodec', 'png',
        '-framerate', String(FPS),
        '-i', '-',
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
        '-crf', '17',
        '-preset', 'medium',
        '-movflags', '+faststart',
        OUT_MP4,
      ];
      const ff = spawn(ffmpegPath, ffArgs, { stdio: ['pipe', 'inherit', 'inherit'] });
      let ffErr = null;
      ff.on('error', (e) => { ffErr = e; });

      const tStart = Date.now();
      for (let i = 0; i < TOTAL_FRAMES; i++) {
        if (ffErr) throw ffErr;
        const sec = i / FPS;
        await page.evaluate((s) => {
          window.setReelTime(s);
        }, sec);
        const buf = await page.screenshot({ type: 'png', timeout: 30000 });
        const ok = ff.stdin.write(buf);
        if (!ok) {
          await new Promise((resolve) => ff.stdin.once('drain', resolve));
        }
        if ((i + 1) % 30 === 0 || i === TOTAL_FRAMES - 1) {
          const elapsed = (Date.now() - tStart) / 1000;
          const fpsActual = (i + 1) / Math.max(elapsed, 0.001);
          console.log(`[video] Frame ${i + 1}/${TOTAL_FRAMES} (t=${sec.toFixed(2)}s) — ${fpsActual.toFixed(2)} fps`);
        }
      }
      ff.stdin.end();
      const exitCode = await new Promise((resolve) => ff.on('close', resolve));
      if (exitCode !== 0) {
        throw new Error(`ffmpeg exited with code ${exitCode}`);
      }
      const stat = fs.statSync(OUT_MP4);
      console.log(`[video] DONE -> ${OUT_MP4} (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
    }

    if (fatalErrors.length > 0) {
      throw new Error(`Runtime errors occurred:\n${fatalErrors.join('\n')}`);
    }
  } finally {
    await browser.close().catch(() => {});
    server.close();
  }
}

main().catch((err) => {
  console.error('RENDER_FAILED:', err);
  process.exit(1);
});
