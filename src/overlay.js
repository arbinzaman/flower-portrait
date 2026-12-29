import { clamp, smoothstep } from './prng.js';

// EXACT 15 lines from user prompt:
const CODE_LINES = [
  '// spiral down from the sky into her heart garden',
  'const garden = new HeartGarden({ flowers: 4200 });',
  'camera.spiral({ from: 26, to: 0.95, turns: 1 });',
  '// every flower twinkles like a fairy light',
  'flower.glow = 0.66 + 0.36 * flicker(t * (5 + seed * 9));',
  'onBeat(b => garden.ripple(b, { speed: 9 }));',
  'sky.set({ night: true, moon: true, stars: 4000 });',
  'const wings = swarm(3000, PALETTE).roam(garden.heart);',
  'onBeat(7.48, () => wings.lift(vortex));',
  '// her face, floating — made of 7857 petals',
  'const her = petalSheet("her.png", { petals: 7857 });',
  'her.float({ waves: 2, ripples: wings.landings });',
  'her.eyes.open(14.3);',
  'scene.add(garden, wings, her);',
  'renderer.setAnimationLoop(t => composer.render(t));',
];

const TOTAL_CHARS = CODE_LINES.reduce((acc, line, i) => acc + line.length + (i < CODE_LINES.length - 1 ? 1 : 0), 0);
const VISIBLE_ROWS = 9;
const TYPE_END_TIME = 16.0;

function escapeHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Crisp deterministic JS syntax highlighter for each typed line slice.
 */
function highlightLine(text) {
  if (!text) return '';
  if (text.trimStart().startsWith('//')) {
    return `<span class="tok-comment">${escapeHtml(text)}</span>`;
  }

  // Regex tokenizer handling strings, numbers, keywords, class names, methods, identifiers & punctuation
  const tokenRe =
    /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:const|new|true|false)\b|\b(?:HeartGarden|PALETTE)\b|\b(?:\d+(?:\.\d+)?)\b|[A-Za-z_$][A-Za-z0-9_$]*(?=\s*\()|[A-Za-z_$][A-Za-z0-9_$]*|[{}()[\].,;:=>+*]+)/g;

  let out = '';
  let last = 0;
  let m;
  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > last) {
      out += escapeHtml(text.slice(last, m.index));
    }
    const tok = m[0];
    if (tok.startsWith('"') || tok.startsWith("'")) {
      out += `<span class="tok-str">${escapeHtml(tok)}</span>`;
    } else if (/^(const|new|true|false)$/.test(tok)) {
      out += `<span class="tok-keyword">${tok}</span>`;
    } else if (/^(HeartGarden|PALETTE)$/.test(tok)) {
      out += `<span class="tok-class">${tok}</span>`;
    } else if (/^\d/.test(tok)) {
      out += `<span class="tok-num">${tok}</span>`;
    } else if (/^[{}()[\].,;:=>+*]+$/.test(tok)) {
      out += `<span class="tok-punct">${escapeHtml(tok)}</span>`;
    } else if (text[m.index + tok.length] === '(') {
      out += `<span class="tok-fn">${escapeHtml(tok)}</span>`;
    } else {
      out += escapeHtml(tok);
    }
    last = m.index + tok.length;
  }
  if (last < text.length) {
    out += escapeHtml(text.slice(last));
  }
  return out;
}

export function createOverlayController({ showCodePanel = true } = {}) {
  const editorBody = document.getElementById('editor-body');
  const cursorPosEl = document.getElementById('cursor-pos');
  const captionPov = document.getElementById('caption-pov');
  const captionFinal = document.getElementById('caption-final');

  function update(t) {
    // 1) Caption transitions
    // 0-14s: "POV: you said you wanted flowers." / "he turned a whole garden into you 🦋"
    const povOut = 1.0 - smoothstep(13.85, 14.38, t);
    captionPov.style.opacity = povOut.toFixed(3);
    captionPov.style.transform = `translateY(${((1.0 - povOut) * -8).toFixed(1)}px)`;

    // 14.5-18.1s: "every flower led me to you" revealed left-to-right in elegant italic serif
    if (t < 14.42) {
      captionFinal.style.opacity = '0';
      captionFinal.style.webkitMaskImage = 'none';
      captionFinal.style.maskImage = 'none';
    } else {
      const reveal = clamp((t - 14.50) / 1.55, 0, 1);
      // Soft feathered horizontal wipe left-to-right
      const p = reveal * 112 - 6;
      const mask = `linear-gradient(to right, rgba(0,0,0,1) ${p.toFixed(1)}%, rgba(0,0,0,0) ${(p + 12).toFixed(1)}%)`;
      captionFinal.style.opacity = smoothstep(14.45, 14.65, t).toFixed(3);
      captionFinal.style.webkitMaskImage = mask;
      captionFinal.style.maskImage = mask;
    }

    // Skip code editor DOM updates in full-bleed website mode
    if (!showCodePanel || !editorBody || !cursorPosEl) return;

    // 2) Code typing steadily from 0s to 16.0s
    const typeProgress = clamp(t / TYPE_END_TIME, 0, 1);
    const typedChars = Math.min(TOTAL_CHARS, Math.floor(typeProgress * TOTAL_CHARS));

    // Convert flat typedChars into array of typed line slices + active (lineIdx, colIdx)
    let rem = typedChars;
    let activeLine = 0;
    let activeCol = 0;
    const typedLines = [];

    for (let i = 0; i < CODE_LINES.length; i++) {
      const full = CODE_LINES[i];
      if (rem >= full.length) {
        typedLines.push(full);
        if (i === CODE_LINES.length - 1 || rem === full.length) {
          activeLine = i;
          activeCol = full.length;
        }
        rem -= full.length;
        if (i < CODE_LINES.length - 1 && rem > 0) {
          rem -= 1; // newline
          if (rem === 0) {
            activeLine = i + 1;
            activeCol = 0;
          }
        } else {
          break;
        }
      } else {
        typedLines.push(full.slice(0, rem));
        activeLine = i;
        activeCol = rem;
        rem = 0;
        break;
      }
    }

    // Blinking pink cursor (~2 Hz deterministic blink, solid when actively typing mid-burst)
    const cursorVisible = t >= 16.0 ? Math.floor(t * 2.1) % 2 === 0 : Math.floor(t * 2.4) % 2 === 0 || (typedChars % 3 !== 0);

    // Smooth vertical window scroll once activeLine reaches row 9+
    const startIdx = Math.max(0, activeLine - (VISIBLE_ROWS - 1));
    let html = '';
    for (let r = 0; r < VISIBLE_ROWS; r++) {
      const li = startIdx + r;
      if (li > activeLine || li >= CODE_LINES.length) break;
      const lineText = typedLines[li] ?? '';
      const isCursorLine = li === activeLine;
      const cursorHtml = isCursorLine
        ? `<span class="pink-cursor" style="opacity:${cursorVisible ? 1 : 0.12}"></span>`
        : '';
      html += `<div class="code-line"><span class="ln">${li + 1}</span><span class="code-content">${highlightLine(lineText)}${cursorHtml}</span></div>`;
    }

    editorBody.innerHTML = html;
    cursorPosEl.textContent = `Ln ${activeLine + 1}, Col ${activeCol + 1}`;
  }

  return { update };
}
