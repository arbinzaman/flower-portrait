<div align="center">

# 🌸 flower-portrait

**An interactive full-screen Three.js night garden that spirals through 4,200 layered 3D flowers, lifts neon-outlined butterflies into a swirling petal vortex, and forms a floating 7,857-petal portrait synced to music.**

[![Live Demo](https://img.shields.io/badge/Live_Demo-Vercel-ff4fa3?style=for-the-badge&logo=vercel&logoColor=white)](https://flower-portrait-phi.vercel.app)
[![Three.js](https://img.shields.io/badge/Three.js-r172-7c3aed?style=for-the-badge&logo=threedotjs&logoColor=white)](https://threejs.org/)
[![Vite](https://img.shields.io/badge/Vite-6-646cff?style=for-the-badge&logo=vite&logoColor=white)](https://vitejs.dev/)
[![60fps 4K](https://img.shields.io/badge/Video-4K_60fps-ffb84d?style=for-the-badge)](#video-showcase)

<p>
  <a href="https://flower-portrait-phi.vercel.app"><strong>Open Live Website</strong></a>
  &nbsp;&bull;&nbsp;
  <a href="https://flower-portrait-phi.vercel.app/?mode=reel">Reel Mode (with Code Panel)</a>
  &nbsp;&bull;&nbsp;
  <a href="https://flower-portrait-phi.vercel.app/?t=17">Jump to Finale</a>
</p>

</div>

---

## Video Showcase

Both previews below are generated directly from the deterministic **4K 60fps** masters (`3840×2160` desktop and `2160×3840` mobile) with synced stereo music (`public/music.mp3`).

<table>
  <tr>
    <th align="center" width="64%">Desktop (PC) — 16:9 &bull; 60 fps</th>
    <th align="center" width="36%">Mobile — 9:16 &bull; 60 fps</th>
  </tr>
  <tr>
    <td align="center" valign="middle">
      <a href="assets/demo-desktop-60fps.mp4">
        <img src="assets/preview-desktop.gif" alt="Desktop 60fps preview of flower-portrait" width="100%" />
      </a>
      <br />
      <sub><a href="assets/demo-desktop-60fps.mp4"><strong>Watch / Download Desktop 720p 60fps MP4 (with audio)</strong></a></sub>
    </td>
    <td align="center" valign="middle">
      <a href="assets/demo-mobile-60fps.mp4">
        <img src="assets/preview-mobile.gif" alt="Mobile 60fps preview of flower-portrait" width="100%" />
      </a>
      <br />
      <sub><a href="assets/demo-mobile-60fps.mp4"><strong>Watch / Download Mobile 720p 60fps MP4 (with audio)</strong></a></sub>
    </td>
  </tr>
</table>

> **Tip:** GitHub previews GIFs inline above. Click either preview (or the links below them) to open the crisp **60 fps H.264 MP4 with full stereo music**. Local 4K masters (`3840×2160` & `2160×3840` at 60 fps) can be rendered anytime with `npm run record:4k`.

---

## Scene Timeline

| Time | What Happens |
| :--- | :--- |
| **0.0 – 1.0s** | Top-down view of a giant heart outlined in creamy-white daisies, filled and surrounded by **4,200** layered 3D flowers and butterflies. |
| **1.0 – 5.0s** | Camera spirals down one full turn to flower level among velvety roses, daisies, tulips, lilies, and blossoms twinkling like fairy lights. |
| **5.0 – 7.5s** | Large stained-glass neon butterflies rise over the field toward a glowing full moon and **4,000** twinkling stars. |
| **7.5 – 10.3s** | **4,200** hot-pink, magenta, molten-gold, coral, and violet petals lift with butterflies in a spinning vortex filling the screen. |
| **10.3 – 12.0s** | Petals settle from the storm and her portrait emerges center-first against a deep navy night sky. |
| **12.0 – 18.1s+** | Her floating **7,857-petal** portrait breathes with two gentle motion waves, expanding butterfly landing ripples, and *"every flower led me to you"* revealed in italic serif. After `18.1s`, the scene stays peacefully alive forever. |

---

## Features & Controls

- **Full-screen interactive website (default):** Opens cleanly with no code editor panel across desktop and mobile (`100dvw × 100dvh`).
- **Auto-play + Scroll Scrubbing:** Tap *"tap to open your garden"* to play with synced music, or **scroll / swipe** at any point to smoothly glide forward and backward through the timeline.
- **Autoplay-safe audio:** Built-in mute/unmute toggle and replay button in the top-left HUD.
- **URL query modes:**
  - `/` — Full-screen scroll & music experience (no code panel)
  - `/?mode=reel` — Exact `1080×1920` vertical reel layout with the live-typing Three.js code panel
  - `/?t=13` — Deep-link directly to any second (`0`–`18.1+`)
  - `Space` — Pause / resume playback

---

## Technical Architecture

- **Real 3D Botanical Flowers (`src/flowers.js`)** — Five procedurally sculpted multi-whorl species (daisy, rose, tulip, lily, blossom) with smooth analytic vertex normals, organic RGBA petal silhouettes, stems, swaying grass, fairy-light twinkle shaders, and expanding beat ripples.
- **ONNX Portrait-to-Petals Pipeline (`scripts/prepare_portrait.py`)** — Removes the background cleanly via `isnet-general-use.onnx` (`onnxruntime`), detects head/neck/tilt geometry, boosts importance on eyes, brows, **glasses frames**, nose, and lips, and Poisson-samples exactly **7,857** petals across 3 ordered depth layers into `public/portrait_petals.json`. Optional `./her_closed.png` enables closed-to-open eye morphing at `14.3s`.
- **Stained-Glass Neon Butterflies (`src/butterflies.js`)** — GPU vertex-flapping hinged wing geometry using `NormalBlending` stained-glass membranes with emissive neon veins and rim outlines (zero additive whiteout). Three hero butterflies land directly on her portrait and trigger synchronized petal ripples.
- **Post-Processing (`src/postprocessing.js`)** — Linear HDR `EffectComposer` pipeline with dynamic depth-of-field tilt-shift, tuned `UnrealBloomPass`, and `ACESFilmicToneMapping`. Automatically disables MSAA above 3 MP for smooth 4K rendering on integrated GPUs.
- **Deterministic 4K 60fps Recorder (`scripts/record_4k.mjs`)** — Fixed-timestep headless Edge capture piping frames and `public/music.mp3` directly into `ffmpeg-static` (H.264 `yuv420p`, AAC stereo) with zero screen-recording dropped frames.

### Project Structure

```text
flower-portrait/
├── index.html                  # App shell, audio element, HUD & captions
├── vite.config.js              # Vite static build config
├── public/
│   ├── music.mp3               # Synced background music track
│   └── portrait_petals.json    # Precomputed 7,857-petal portrait data
├── assets/
│   ├── demo-desktop-60fps.mp4  # 720p 60fps desktop showcase video
│   ├── demo-mobile-60fps.mp4   # 720p 60fps mobile showcase video
│   ├── preview-desktop.gif     # Inline README preview (desktop)
│   └── preview-mobile.gif      # Inline README preview (mobile)
├── src/
│   ├── main.js                 # Scene init, audio sync, scroll engine, ?record=1 / ?mode=reel
│   ├── cameraRig.js            # Adaptive desktop/mobile & reel spiral camera rig
│   ├── flowers.js              # 4,200 sculpted 3D flowers, stems, grass & shader
│   ├── butterflies.js          # Flapping neon stained-glass swarms & landing events
│   ├── vortexAndPortrait.js    # 4,200 storm petals & 7,857 floating portrait petals
│   ├── sky.js                  # Cosmic navy dome, 4,000 stars & glowing full moon
│   ├── textures.js             # Procedural petal, wing, moon & glow textures
│   ├── postprocessing.js       # HDR EffectComposer, DoF, bloom & output pass
│   ├── overlay.js              # Captions & reel-mode syntax-highlighted code typing
│   ├── prng.js                 # Seeded deterministic PRNG & easing helpers
│   └── style.css               # Responsive website & 1080x1920 reel styles
└── scripts/
    ├── prepare_portrait.py     # ONNX cutout + 7,857-petal sampler
    ├── record_4k.mjs           # 4K 60fps PC & mobile exporter + README GIF/MP4 builder
    └── render.mjs              # Fixed-timestep 1080x1920 reel exporter
```

---

## Quick Start

```bash
git clone https://github.com/arbinzaman/flower-portrait.git
cd flower-portrait
npm install
npm run dev
```

### Build for Production

```bash
npm run build
```

### Record 4K 60fps Videos (PC & Mobile)

Renders `videos/flower-portrait-desktop-4k-60fps.mp4` (`3840×2160`, 60 fps) and `videos/flower-portrait-mobile-4k-60fps.mp4` (`2160×3840`, 60 fps) with synced audio, plus updated `assets/` MP4s and GIFs:

```bash
npm run build
npm run record:4k
```

To record only one target:

```bash
node scripts/record_4k.mjs --only=desktop
node scripts/record_4k.mjs --only=mobile
```

---

## Deployment

- **Vercel:** Connected to `main` — live at **https://flower-portrait-phi.vercel.app**. Every push to `main` redeploys automatically.
- **GitHub Pages:** Workflow included at `.github/workflows/deploy.yml` (enable once under **Settings → Pages → Source: GitHub Actions**).

---

<div align="center">
  <sub>Made with Three.js &amp; heart by <strong>@arbinzaman</strong></sub>
</div>
