# flower-portrait

An interactive full-screen Three.js night garden that spirals down through **4,200** layered 3D flowers, lifts neon-outlined butterflies into a swirling petal vortex, and reveals a floating **7,857-petal** portrait synced to music.

- **Website mode (default URL):** Full-screen responsive experience with **no code panel**. Tap once to start the music + animation, or **scroll / swipe** anytime to smoothly glide forward and backward through the scene. At the finale, her floating portrait stays gently alive with drifting butterflies and landing ripples.
- **Reel mode (`?mode=reel`):** Exact `1080×1920` vertical reel layout with the live-typing Three.js code panel.
- Jump directly to any timestamp with `?t=13`, or press `Space` to pause/resume.

## Local Development

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
```

## Deployment

GitHub Pages auto-deploys from `main` via `.github/workflows/deploy.yml`.
Enable it once in **Settings → Pages → Source: GitHub Actions**.

Made with Three.js by **@arbinzaman**.
