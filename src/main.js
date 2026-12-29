import * as THREE from 'three';
import './style.css';
import { createSkySystem } from './sky.js';
import { createHeartGarden } from './flowers.js';
import { createButterflySystem } from './butterflies.js';
import { createVortexAndPortrait } from './vortexAndPortrait.js';
import { createCameraRig } from './cameraRig.js';
import { createPostProcessing } from './postprocessing.js';
import { createOverlayController } from './overlay.js';

const REEL_W = 1080;
const REEL_H = 1920;
const DURATION = 18.1;

async function init() {
  const params = new URLSearchParams(window.location.search);
  const isCapture = params.get('capture') === '1';
  const isRecord = params.get('record') === '1';
  const isReel = isCapture || params.get('mode') === 'reel';

  if (isReel) document.body.classList.add('reel-mode');
  if (isCapture) document.body.classList.add('capture-mode');

  const initW = isReel ? REEL_W : window.innerWidth;
  const initH = isReel ? REEL_H : window.innerHeight;
  const dpr = isReel ? 1 : Math.min(window.devicePixelRatio || 1, isRecord ? 4 : 2);

  const canvas = document.getElementById('webgl');
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: isCapture || isRecord,
  });
  renderer.setPixelRatio(dpr);
  renderer.setSize(initW, initH, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x040615, 1);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x040615);

  const cameraRig = createCameraRig(initW, initH, isReel);
  const sky = createSkySystem();
  const garden = createHeartGarden();
  const butterflies = createButterflySystem();
  const portrait = await createVortexAndPortrait();
  const post = createPostProcessing(
    renderer,
    scene,
    cameraRig.camera,
    Math.round(initW * dpr),
    Math.round(initH * dpr)
  );
  const overlay = createOverlayController({ showCodePanel: isReel });

  scene.add(sky.group);
  scene.add(garden.group);
  scene.add(butterflies.group);
  scene.add(portrait.group);

  let currentTime = 0;

  function renderAtTime(t) {
    currentTime = Math.max(0, Number(t) || 0);
    cameraRig.update(currentTime);
    sky.update(currentTime);
    garden.update(currentTime);
    butterflies.update(currentTime);
    portrait.update(currentTime);
    post.update(currentTime);
    overlay.update(currentTime);
    post.composer.render();
  }

  // Deterministic frame control for headless Playwright export
  window.setReelTime = (t) => {
    renderAtTime(Math.min(DURATION, Math.max(0, Number(t) || 0)));
    return currentTime;
  };

  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  window.__WEBGL_RENDERER__ = dbg
    ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)
    : gl.getParameter(gl.RENDERER);
  window.__REEL_META__ = {
    mode: isReel ? (isCapture ? 'capture' : 'reel') : 'website',
    width: initW,
    height: initH,
    duration: DURATION,
    flowers: garden.flowerCount,
    portraitPetals: portrait.count,
    hasClosedEyes: portrait.hasClosedEyes,
  };

  renderAtTime(0.0);
  window.__REEL_READY__ = true;

  if (isCapture) return;

  // Common interactive UI references
  const stage = document.getElementById('stage');
  const bgMusic = document.getElementById('bg-music');
  const startOverlay = document.getElementById('start-overlay');
  const hudControls = document.getElementById('hud-controls');
  const btnMute = document.getElementById('btn-mute');
  const btnReplay = document.getElementById('btn-replay');
  const scrollBar = document.getElementById('scroll-progress-bar');
  const scrollHint = document.getElementById('scroll-hint');

  const updateProgressUI = (t) => {
    if (isReel || !scrollBar) return;
    const pct = Math.max(0, Math.min(100, (t / DURATION) * 100));
    scrollBar.style.width = `${pct.toFixed(2)}%`;
    if (scrollHint) {
      scrollHint.style.opacity = t > 1.2 ? '0' : '1';
    }
  };

  // Deterministic 4K 60fps website recording mode (?record=1)
  if (isRecord) {
    startOverlay.classList.add('is-hidden');
    hudControls.classList.remove('hud-hidden');
    window.setRecordTime = (t) => {
      const sec = Math.max(0, Number(t) || 0);
      renderAtTime(sec);
      updateProgressUI(sec);
      btnReplay.classList.toggle('is-finale', sec >= 17.8);
      return sec;
    };
    window.setRecordTime(0.0);
    return;
  }

  const handleResize = () => {
    if (isReel) {
      const s = Math.min(window.innerWidth / REEL_W, window.innerHeight / REEL_H);
      stage.style.transform = `scale(${s})`;
    } else {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      const curDpr = Math.min(window.devicePixelRatio || 1, 2);
      renderer.setPixelRatio(curDpr);
      renderer.setSize(w, h, false);
      cameraRig.setViewport(w, h, false);
      post.resize(Math.round(w * curDpr), Math.round(h * curDpr));
      renderAtTime(currentTime);
    }
  };
  handleResize();
  window.addEventListener('resize', handleResize);

  const maxScroll = () => Math.max(1, document.documentElement.scrollHeight - window.innerHeight);

  let hasStarted = false;
  let playMode = 'auto'; // 'auto' | 'scroll'
  let isPostFinale = false;
  let paused = false;
  let liveTime = 0;
  let targetScrollTime = 0;
  let finaleHoldOffset = 0;
  let idleTime = 0;
  let lastNow = performance.now();
  let lastAutoScrollY = 0;

  const setScrollProgress = (t) => {
    if (isReel) return;
    const targetY = Math.max(0, Math.min(1, t / DURATION)) * maxScroll();
    lastAutoScrollY = targetY;
    if (Math.abs(window.scrollY - targetY) > 1.5) {
      window.scrollTo({ top: targetY, behavior: 'auto' });
    }
  };

  const revealChrome = () => {
    startOverlay.classList.add('is-hidden');
    hudControls.classList.remove('hud-hidden');
  };

  const startAutoPlay = ({ fromReplay = false } = {}) => {
    hasStarted = true;
    playMode = 'auto';
    isPostFinale = false;
    paused = false;
    liveTime = 0;
    targetScrollTime = 0;
    finaleHoldOffset = 0;
    lastNow = performance.now();

    revealChrome();
    btnReplay.classList.remove('is-finale');
    setScrollProgress(0);

    if (bgMusic) {
      bgMusic.currentTime = 0;
      const p = bgMusic.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
    if (fromReplay) {
      renderAtTime(0.0);
      updateProgressUI(0.0);
    }
  };

  // Switch seamlessly into scroll-scrub mode whenever scroll diverges from auto position
  const engageScrollMode = () => {
    if (isReel) return;
    if (playMode === 'auto' && Math.abs(window.scrollY - lastAutoScrollY) <= 14) return;
    if (!hasStarted) {
      hasStarted = true;
      revealChrome();
      if (bgMusic && bgMusic.paused) {
        bgMusic.play().catch(() => {});
      }
    }
    playMode = 'scroll';
    paused = false;
    targetScrollTime = Math.max(0, Math.min(1, window.scrollY / maxScroll())) * DURATION;
    if (targetScrollTime < DURATION - 0.15) {
      finaleHoldOffset = 0;
      isPostFinale = false;
      btnReplay.classList.remove('is-finale');
    }
  };

  if (!isReel) {
    window.addEventListener('wheel', () => {
      playMode = 'scroll';
    }, { passive: true });
    window.addEventListener('touchmove', () => {
      playMode = 'scroll';
    }, { passive: true });
    window.addEventListener('scroll', () => {
      engageScrollMode();
    }, { passive: true });
  }

  // Deep-link ?t=<sec> bypasses start overlay and jumps straight to that second
  const tParam = params.get('t');
  if (tParam !== null) {
    hasStarted = true;
    playMode = 'scroll';
    paused = true;
    liveTime = Math.max(0, Number(tParam) || 0);
    targetScrollTime = Math.min(DURATION, liveTime);
    isPostFinale = liveTime >= DURATION;
    revealChrome();
    if (isPostFinale) btnReplay.classList.add('is-finale');
    setScrollProgress(liveTime);
    renderAtTime(liveTime);
    updateProgressUI(liveTime);
  }

  startOverlay.addEventListener('click', () => startAutoPlay());
  startOverlay.addEventListener('keydown', (e) => {
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      startAutoPlay();
    }
  });

  btnMute.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!bgMusic) return;
    bgMusic.muted = !bgMusic.muted;
    btnMute.classList.toggle('is-muted', bgMusic.muted);
  });

  btnReplay.addEventListener('click', (e) => {
    e.stopPropagation();
    startAutoPlay({ fromReplay: true });
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space') {
      e.preventDefault();
      if (!hasStarted) {
        startAutoPlay();
        return;
      }
      paused = !paused;
      lastNow = performance.now();
      if (bgMusic && playMode === 'auto' && !isPostFinale) {
        if (paused) bgMusic.pause();
        else bgMusic.play().catch(() => {});
      }
    }
  });

  const tick = (now) => {
    const dt = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
    lastNow = now;

    if (!hasStarted) {
      // Twinkling live heart garden behind tap-to-open glass overlay
      idleTime += dt;
      const gentleT = Math.sin(idleTime * 0.55) * 0.08 + 0.08;
      cameraRig.update(0.0);
      sky.update(0.0);
      garden.update(idleTime * 0.55);
      butterflies.update(gentleT);
      portrait.update(0.0);
      post.update(0.0);
      overlay.update(0.0);
      post.composer.render();
      updateProgressUI(0.0);
    } else if (!paused) {
      if (playMode === 'auto') {
        if (!isPostFinale && bgMusic && !bgMusic.paused && !bgMusic.ended && bgMusic.currentTime > 0.02) {
          liveTime = bgMusic.currentTime;
        } else {
          liveTime += dt;
        }
        if (!isPostFinale && liveTime >= DURATION) {
          isPostFinale = true;
          btnReplay.classList.add('is-finale');
        }
        if (!isPostFinale) setScrollProgress(liveTime);
        renderAtTime(liveTime);
        updateProgressUI(liveTime);
      } else {
        // Silky damped scroll scrubbing + live breathing hold at bottom finale!
        liveTime += (targetScrollTime - liveTime) * Math.min(1, dt * 8.5);
        if (targetScrollTime >= DURATION - 0.15 && Math.abs(targetScrollTime - liveTime) < 0.08) {
          finaleHoldOffset += dt;
          btnReplay.classList.add('is-finale');
          isPostFinale = true;
        }
        const renderT = liveTime + finaleHoldOffset;
        renderAtTime(renderT);
        updateProgressUI(liveTime);
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

init().catch((err) => {
  console.error('REEL_INIT_ERROR:', err);
  window.__REEL_ERROR__ = String(err && err.stack ? err.stack : err);
});
