"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { parseGIF, decompressFrames } from "gifuct-js";
import { HERO_BG, HERO_FG } from "./blizzardPalette";

/* ------------------------------------------------------------------ *
 *  ART-DIRECTION KNOBS                                                *
 *  All visual behavior is driven by the constants in this block.     *
 *  Tweak freely — the canvas is fully redrawn on resize.             *
 *                                                                    *
 *  Palette / inversion lives in ./blizzardPalette.ts so the same     *
 *  toggle drives both the canvas and the page-level overlay text.    *
 * ------------------------------------------------------------------ */

// ---- DEFAULT ASSET (used when no src prop is passed) ---------------
const LOGO_SRC_SVG = "/w4th-logo.svg";
const LOGO_SRC_PNG = "/w4th-logo.png";
const USE_PNG = false;  // ← toggle for standalone / direct use
const DEFAULT_SRC = USE_PNG ? LOGO_SRC_PNG : LOGO_SRC_SVG;
const DEFAULT_COVER = false;
// -------------------------------------------------------------------

type BlizzardLogoHeroProps = {
  /** Image URL to render. Defaults to the toggle-controlled logo above. */
  src?: string;
  /**
   * true  → scale image to cover the full canvas (artist portrait).
   * false → centered at logoScale fraction of canvas (logo treatment).
   */
  coverCanvas?: boolean;
  /**
   * Invert luminance before dithering — use for images where the subject is
   * light-on-dark (typical photo) so ink density reads the right way round.
   */
  invertImage?: boolean;
  /**
   * 0 = normal blizzard, 1 = full whiteout.
   * Driven by the slide transition in SliderShell; the canvas reads it via a
   * ref so the rAF loop never needs to restart.
   */
  blizzardIntensity?: number;
};

const BG_COLOR = HERO_BG;
const FG_COLOR = HERO_FG;

// Storm intensity & physics
const snowDensity = 0.0071;   // particles per pixel of canvas area (capped below)
const windStrength = 1.6;      // horizontal drift magnitude (px/frame)
const fallSpeed = 0.3;       // base vertical velocity (px/frame)
const noiseScale = 0.04;   // granularity of wind variation across space/time
const baseWind = 0.45;       // constant prevailing wind direction (-1..1)
const MAX_PARTICLES_DESKTOP = 8000;
const MAX_PARTICLES_MOBILE = 2000;

// Bitmap rendering
const pixelSize = 1;         // size of every square — snow AND logo "pixels"
const ditherStrength = 0.2; // 0 = hard threshold, 1 = heavy ordered dithering
const logoScale = 0.90;      // logo width as fraction of min(viewport w, h)
// Per-format thresholds:
// coverCanvas=false (logo/SVG) → low value boldens flat vectors
// coverCanvas=true  (artist PNG) → higher value expresses tonal depth
const logoThresholdLogo = 0.07;
const logoThresholdCover = 0.65;

// Transition blowout
// How much to multiply wind at peak blizzard intensity (blizzardIntensity = 1).
const WIND_MULT_PEAK = 6;

// Composition
const snowBehindLogo = true; // draw snow under the logo instead of over it

/* ---- LOGO ↔ SNOW INTERACTION ------------------------------------- *
 *  Option A: snow flips to BG_COLOR when its grid cell is over the   *
 *            logo — so flakes "land on" the black mark.              *
 *  Option C: edges of the logo shimmer / erode with the wind, like   *
 *            the storm is scouring the sign.                         *
 *  Both can be toggled independently to compare.                     *
 * ------------------------------------------------------------------ */

const snowInvertOverLogo = false; // Option A
const logoErosion = true;        // Option C
const erosionStrength = 0.1;    // 0..1 — chance an edge cell flips at peak noise
const erosionTimeScale = 0.01;    // temporal speed of the shimmer
const erosionSpatialScale = 0.0020; // how busy the shimmer pattern is per cell

/* ---- UNIFIED SNOW TEXTURE ---------------------------------------- *
 *  Apply the same dither/erosion logic from the logo to the snow     *
 *  layer so both elements feel like they belong to one system.       *
 * ------------------------------------------------------------------ */

// Flicker individual particles with the same hash-noise window as logo edges.
// Shares erosionStrength / erosionTimeScale / erosionSpatialScale above.
const snowErosion = true;

// Apply the Bayer 4×4 screen to the snow *population* — cells above the
// threshold are suppressed, giving the field the same ordered-dither texture
// as the logo bitmap.  0 = no screening (uniform), 1 = maximum screening.
const snowDither = true;
const snowDitherDensity = 1; // fraction of Bayer cells allowed through

// Particle shape:
//   "square" → original single filled square
//   "cross"  → 4-arm pixel cross (+) with center gap — reads as a snowflake
const snowShape: "square" | "cross" = "square";

/* ------------------------------------------------------------------ */

// Standard 4x4 Bayer matrix, normalized to 0..1.
const BAYER_4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
].map((row) => row.map((v) => (v + 0.5) / 16));

type Particle = {
  x: number;
  y: number;
  vy: number;
  size: number;
  seed: number;
};

// Cheap, deterministic hash-noise. Not Perlin, but enough variation
// for non-uniform wind without pulling in a dependency.
function hashNoise(x: number, y: number, t: number) {
  const s = Math.sin(x * 12.9898 + y * 78.233 + t * 0.013) * 43758.5453;
  return s - Math.floor(s); // 0..1
}

export default function BlizzardLogoHero({
  src: srcProp,
  coverCanvas: coverCanvasProp,
  invertImage = false,
  blizzardIntensity = 0,
}: BlizzardLogoHeroProps = {}) {
  const src = srcProp ?? DEFAULT_SRC;
  const coverCanvas = coverCanvasProp ?? DEFAULT_COVER;
  const logoThreshold = coverCanvas ? logoThresholdCover : logoThresholdLogo;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Sync the intensity into a ref so the rAF loop can always read the
  // latest value without restarting. useLayoutEffect fires synchronously
  // before paint, so the ref is always fresh before the next rAF tick.
  const intensityRef = useRef(blizzardIntensity);
  useLayoutEffect(() => {
    intensityRef.current = blizzardIntensity;
  }, [blizzardIntensity]);

  // `src`, `coverCanvas`, and `logoThreshold` are intentionally omitted from
  // the dep array — the parent uses `key={slide.id}` to force a full remount
  // on every slide change, so the effect always captures the correct values.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    let rafId = 0;
    let particles: Particle[] = [];

    // Pre-rendered "stable" portion of the logo (non-edge ink cells).
    let logoBaseCanvas: HTMLCanvasElement | null = null;

    
    
    // Per-cell masks at block resolution.
    let logoMask: Uint8Array | null = null;   // 1 = ink cell
    let edgeCells: Int32Array | null = null;  // flat list [bx, by, baseInk] triples for fast iteration
    let logoCols = 0;
    let logoRows = 0;
    let logoX = 0;                            // top-left pixel of logo on canvas
    let logoY = 5;
    let logoW = 0;
    let logoH = 0;

    let logoMissing = false;
    let logoLoaded = false;
    // Detect touch devices at runtime (inside the effect, after mount).
    const isMobile = navigator.maxTouchPoints > 0;
    const MAX_PARTICLES = isMobile ? MAX_PARTICLES_MOBILE : MAX_PARTICLES_DESKTOP;

    let width = 0;
    let height = 0;
    let dpr = 1;
    const startTime = performance.now();

    // The source SVG image (kept alive across resizes so we can re-rasterize).
    // No crossOrigin flag — the SVG is same-origin; adding it would cause
    // mobile browsers to fail the CORS check and fire onerror.
    const sourceImg = new Image();
    sourceImg.decoding = "async";

    // GIF animation state
    let isGif = false;
    let gifFrames: any[] = [];
    let gifFrameImages: HTMLImageElement[] = []; // Preprocessed Image objects
    let currentGifFrame = 0;
    let lastGifFrameTime = 0;

    /* ---------- GIF parsing ---------- */

    const loadGif = async (url: string) => {
      try {
        const response = await fetch(url);
        const arrayBuffer = await response.arrayBuffer();
        const gif = parseGIF(arrayBuffer);
        const frames = decompressFrames(gif, true);
        
        if (frames.length > 0) {
          isGif = true;
          gifFrames = frames;
          currentGifFrame = 0;
          lastGifFrameTime = performance.now();
          
          // Preprocess ALL frames into Image objects
          const frameWidth = frames[0].dims.width;
          const frameHeight = frames[0].dims.height;
          
          // Set dimensions immediately
          Object.defineProperty(sourceImg, 'naturalWidth', { value: frameWidth, writable: false, configurable: true });
          Object.defineProperty(sourceImg, 'naturalHeight', { value: frameHeight, writable: false, configurable: true });
          
          const loadPromises = frames.map((frame: any, index: number) => {
            return new Promise<void>((resolve) => {
              const tempCanvas = document.createElement('canvas');
              tempCanvas.width = frameWidth;
              tempCanvas.height = frameHeight;
              const tempCtx = tempCanvas.getContext('2d');
              
              if (tempCtx) {
                const imageData = tempCtx.createImageData(frameWidth, frameHeight);
                imageData.data.set(frame.patch);
                tempCtx.putImageData(imageData, 0, 0);
                
                const img = new Image();
                img.onload = () => {
                  gifFrameImages[index] = img;
                  resolve();
                };
                img.onerror = () => resolve();
                img.src = tempCanvas.toDataURL();
              } else {
                resolve();
              }
            });
          });
          
          // Wait for all frames to be preprocessed
          await Promise.all(loadPromises);
          
          // Set the first frame as the source
          if (gifFrameImages.length > 0) {
            sourceImg.src = gifFrameImages[0].src;
            logoLoaded = true;
            logoMissing = false;
            buildLogoBitmap();
          }
        }
      } catch (error) {
        console.error('Failed to load GIF:', error);
        logoMissing = true;
        isGif = false;
      }
    };

    /* ---------- logo bitmap pipeline ---------- */

    const buildLogoBitmap = () => {
      if (!logoLoaded || logoMissing) {
        logoBaseCanvas = null;
        logoMask = null;
        edgeCells = null;
        return;
      }

      // For GIFs, use the preprocessed frame image directly
      if (isGif && gifFrameImages.length > 0) {
        sourceImg.src = gifFrameImages[currentGifFrame].src;
      }

      let rasterDrawX = 0;
      let rasterDrawY = 0;
      let rasterDrawW: number;
      let rasterDrawH: number;

      if (coverCanvas) {
        // Cover the full canvas — scale to fill, crop to center (object-fit: cover).
        logoW = Math.floor(width / pixelSize) * pixelSize;
        logoH = Math.floor(height / pixelSize) * pixelSize;
        logoCols = logoW / pixelSize;
        logoRows = logoH / pixelSize;
        logoX = 0;
        logoY = 0;

        const naturalW = sourceImg.naturalWidth || 1;
        const naturalH = sourceImg.naturalHeight || 1;
        const scaleX = logoW / naturalW;
        const scaleY = logoH / naturalH;
        const scale = Math.max(scaleX, scaleY);
        rasterDrawW = Math.round(naturalW * scale);
        rasterDrawH = Math.round(naturalH * scale);
        rasterDrawX = Math.floor((logoW - rasterDrawW) / 2);
        rasterDrawY = Math.floor((logoH - rasterDrawH) / 2);
      } else {
        const minSide = Math.min(width, height);
        const targetW = Math.max(64, Math.floor(minSide * logoScale));
        const aspect = sourceImg.naturalHeight / sourceImg.naturalWidth || 0.75;
        const targetH = Math.floor(targetW * aspect);

        logoW = Math.ceil(targetW / pixelSize) * pixelSize;
        logoH = Math.ceil(targetH / pixelSize) * pixelSize;
        logoCols = logoW / pixelSize;
        logoRows = logoH / pixelSize;
        logoX = Math.floor((width - logoW) / 2);
        logoY = height - logoH;

        rasterDrawX = 0;
        rasterDrawY = 0;
        rasterDrawW = targetW;
        rasterDrawH = targetH;
      }

      // Step 1: rasterize the source image to a temp canvas.
      const raster = document.createElement("canvas");
      raster.width = logoW;
      raster.height = logoH;
      const rctx = raster.getContext("2d");
      if (!rctx) return;
      rctx.clearRect(0, 0, logoW, logoH);
      rctx.drawImage(sourceImg, rasterDrawX, rasterDrawY, rasterDrawW, rasterDrawH);
      let src: Uint8ClampedArray;
      try {
        src = rctx.getImageData(0, 0, logoW, logoH).data;
      } catch {
        // Canvas is tainted (e.g. CORS) — skip logo rendering.
        logoMissing = true;
        return;
      }

      // Step 2: dither into a 1-bit mask at block resolution.
      const mask = new Uint8Array(logoCols * logoRows);

      for (let by = 0; by < logoRows; by++) {
        for (let bx = 0; bx < logoCols; bx++) {
          const px = bx * pixelSize;
          const py = by * pixelSize;
          let sumLum = 0;
          let sumA = 0;
          let count = 0;
          const maxX = Math.min(px + pixelSize, logoW);
          const maxY = Math.min(py + pixelSize, logoH);
          for (let y = py; y < maxY; y++) {
            for (let x = px; x < maxX; x++) {
              const i = (y * logoW + x) * 4;
              const r = src[i];
              const g = src[i + 1];
              const b = src[i + 2];
              const a = src[i + 3] / 255;
              const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
              sumLum += lum;
              sumA += a;
              count++;
            }
          }
          const avgLum = count ? sumLum / count : 1;
          const avgA = count ? sumA / count : 0;
          const rawValue = avgA < 0.05 ? 1 : avgLum * avgA + (1 - avgA);
          const value = invertImage ? 1 - rawValue : rawValue;

          const threshold =
            logoThreshold + (BAYER_4[by & 3][bx & 3] - 0.5) * ditherStrength;

          mask[by * logoCols + bx] = value < threshold ? 1 : 0;
        }
      }

      // Step 3: edge mask — boundary cells include both ink-with-empty-neighbor
      //         AND empty-with-ink-neighbor (so erosion can grow outward too).
      const edges = new Uint8Array(logoCols * logoRows);
      for (let by = 0; by < logoRows; by++) {
        for (let bx = 0; bx < logoCols; bx++) {
          const idx = by * logoCols + bx;
          const here = mask[idx];
          let differs = false;
          if (bx > 0 && mask[idx - 1] !== here) differs = true;
          else if (bx < logoCols - 1 && mask[idx + 1] !== here) differs = true;
          else if (by > 0 && mask[idx - logoCols] !== here) differs = true;
          else if (by < logoRows - 1 && mask[idx + logoCols] !== here)
            differs = true;
          if (differs) edges[idx] = 1;
        }
      }

      // Pack edge cells into a flat list for fast per-frame iteration.
      let edgeCount = 0;
      for (let i = 0; i < edges.length; i++) if (edges[i]) edgeCount++;
      const cells = new Int32Array(edgeCount * 3);
      let w = 0;
      for (let by = 0; by < logoRows; by++) {
        for (let bx = 0; bx < logoCols; bx++) {
          const idx = by * logoCols + bx;
          if (edges[idx]) {
            cells[w++] = bx;
            cells[w++] = by;
            cells[w++] = mask[idx]; // baseInk
          }
        }
      }

      // Step 4: pre-render the stable (non-edge) ink cells once.
      const base = document.createElement("canvas");
      base.width = logoW;
      base.height = logoH;
      const bctx = base.getContext("2d");
      if (!bctx) return;
      bctx.fillStyle = FG_COLOR;
      for (let by = 0; by < logoRows; by++) {
        for (let bx = 0; bx < logoCols; bx++) {
          const idx = by * logoCols + bx;
          if (mask[idx] && !edges[idx]) {
            bctx.fillRect(bx * pixelSize, by * pixelSize, pixelSize, pixelSize);
          }
        }
      }

      logoBaseCanvas = base;
      logoMask = mask;
      edgeCells = cells;
    };

    /* ---------- particles ---------- */

    const seedParticles = () => {
      const raw = Math.floor(width * height * snowDensity);
      const count = Math.max(0, Math.min(raw, MAX_PARTICLES));
      particles = new Array(count).fill(0).map(() => makeParticle(true));
    };

    const makeParticle = (initial: boolean): Particle => {
      const size =
        pixelSize * (Math.random() < 0.18 ? 2 : 1); // occasional fatter flake
      return {
        x: Math.random() * width,
        y: initial ? Math.random() * height : -size - Math.random() * 40,
        vy: fallSpeed * (0.75 + Math.random() * 0.7),
        size,
        seed: Math.random() * 1000,
      };
    };

    /* ---------- sizing ---------- */

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      // Read from the canvas's CSS-laid-out container so the canvas respects
      // whatever size the parent element has (square centered box, or full-screen).
      const parent = canvas.parentElement;
      width = parent ? parent.clientWidth : window.innerWidth;
      height = parent ? parent.clientHeight : window.innerHeight;
      if (width === 0 || height === 0) {
        width = window.innerWidth;
        height = window.innerHeight;
      }
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = false;
      buildLogoBitmap();
      seedParticles();
    };

    /* ---------- render loop ---------- */

    const drawFallback = () => {
      ctx.fillStyle = FG_COLOR;
      ctx.font =
        "12px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(
        "w4th-logo.svg not found in /public",
        width / 2,
        height / 2
      );
    };

    const drawLogo = (t: number) => {
      if (logoMissing) {
        drawFallback();
        return;
      }
      if (!logoBaseCanvas || !edgeCells) return;

      // Base (non-edge) cells, single blit.
      ctx.drawImage(logoBaseCanvas, logoX, logoY);

      // Edge cells, painted per-frame so they can shimmer.
      ctx.fillStyle = FG_COLOR;
      const cells = edgeCells;
      const len = cells.length;
      for (let i = 0; i < len; i += 3) {
        const bx = cells[i];
        const by = cells[i + 1];
        const baseInk = cells[i + 2];

        let ink = baseInk;
        if (logoErosion) {
          // Smooth-ish per-cell, per-time noise. Flip the edge state when the
          // noise crosses a threshold derived from `erosionStrength`.
          const n = hashNoise(
            bx * erosionSpatialScale,
            by * erosionSpatialScale,
            t * erosionTimeScale
          );
          // Symmetric flip window centred on 0.5; width = erosionStrength.
          if (n > 0.5 - erosionStrength * 0.5 && n < 0.5 + erosionStrength * 0.5) {
            ink = baseInk ? 0 : 1;
          }
        }

        if (ink) {
          ctx.fillRect(
            logoX + bx * pixelSize,
            logoY + by * pixelSize,
            pixelSize,
            pixelSize
          );
        }
      }
    };

    const isOverLogo = (px: number, py: number) => {
      if (!logoMask) return false;
      const lx = Math.floor((px - logoX) / pixelSize);
      const ly = Math.floor((py - logoY) / pixelSize);
      if (lx < 0 || ly < 0 || lx >= logoCols || ly >= logoRows) return false;
      return logoMask[ly * logoCols + lx] === 1;
    };

    const drawSnow = (t: number) => {
      let currentStyle: string = FG_COLOR;
      ctx.fillStyle = currentStyle;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];

        // Non-uniform wind: prevailing direction + spatial/temporal noise.
        // Wind multiplies dramatically during the blizzard transition.
        const gustMult = 1 + intensityRef.current * WIND_MULT_PEAK;
        const n = hashNoise(p.x * noiseScale, p.y * noiseScale, t + p.seed);
        const wind = windStrength * gustMult * (baseWind + (n - 0.5) * 1.6);

        p.x += wind;
        p.y += p.vy;

        // Wrap horizontally; respawn off the top when falling out the bottom.
        if (p.x < -p.size) p.x = width + p.size;
        else if (p.x > width + p.size) p.x = -p.size;
        if (p.y > height + p.size) {
          p.x = Math.random() * width;
          p.y = -p.size - Math.random() * 20;
          p.vy = fallSpeed * (0.75 + Math.random() * 0.7);
        }

        // Snap to pixel grid for that bitmap feel.
        const sx = Math.floor(p.x / pixelSize) * pixelSize;
        const sy = Math.floor(p.y / pixelSize) * pixelSize;

        // Bayer dither screen — suppress particles in Bayer cells that exceed
        // the density threshold, giving the snow field the same hatched texture
        // as the logo bitmap.
        if (snowDither) {
          const bxi = Math.floor(sx / pixelSize) & 3;
          const byi = Math.floor(sy / pixelSize) & 3;
          if (BAYER_4[byi][bxi] > snowDitherDensity) continue;
        }

        // Erosion flicker — apply the same hash-noise window used on logo edges
        // so individual flakes shimmer in sync with the mark.
        if (snowErosion) {
          const en = hashNoise(
            sx * erosionSpatialScale,
            sy * erosionSpatialScale,
            t * erosionTimeScale + p.seed
          );
          if (en > 0.5 - erosionStrength * 0.5 && en < 0.5 + erosionStrength * 0.5) {
            continue;
          }
        }

        // Option A — color sample against the logo mask. Snow becomes BG_COLOR
        // (off-white) when its grid cell sits on top of an ink cell.
        const overLogo = snowInvertOverLogo && isOverLogo(sx, sy);
        const desired = overLogo ? BG_COLOR : FG_COLOR;
        if (desired !== currentStyle) {
          currentStyle = desired;
          ctx.fillStyle = desired;
        }
        // Draw the particle shape.
        if (snowShape === "cross") {
          const arm = p.size;
          // top arm
          ctx.fillRect(sx, sy - arm, arm, arm);
          // bottom arm
          ctx.fillRect(sx, sy + arm, arm, arm);
          // left arm
          ctx.fillRect(sx - arm, sy, arm, arm);
          // right arm
          ctx.fillRect(sx + arm, sy, arm, arm);
          // center gap — intentionally not drawn
        } else {
          ctx.fillRect(sx, sy, p.size, p.size);
        }
      }
    };

    const frame = () => {
      const t = (performance.now() - startTime) / 1000;

      // GIF frame cycling
      if (isGif && gifFrames.length > 1) {
        const now = performance.now();
        const currentFrame = gifFrames[currentGifFrame];
        const delay = currentFrame.delay || 100; // default 100ms if no delay specified
        
        if (now - lastGifFrameTime >= delay) {
          currentGifFrame = (currentGifFrame + 1) % gifFrames.length;
          lastGifFrameTime = now;
          buildLogoBitmap();
        }
      }

      ctx.fillStyle = BG_COLOR;
      ctx.fillRect(0, 0, width, height);

      if (snowBehindLogo) {
        drawSnow(t);
        drawLogo(t);
      } else {
        drawLogo(t);
        drawSnow(t);
      }

      // Blizzard whiteout overlay — grows from transparent to solid off-white
      // as intensity rises; the image dissolves into the storm.
      // Always use off-white (#fafaf8) for the blowout regardless of palette.
      const iv = intensityRef.current;
      if (iv > 0) {
        // Cubic ease makes the final snap to white feel like a gust peak.
        ctx.globalAlpha = Math.min(1, iv * iv * (3 - 2 * iv));
        ctx.fillStyle = "#fafaf8";
        ctx.fillRect(0, 0, width, height);
        ctx.globalAlpha = 1;
      }

      rafId = requestAnimationFrame(frame);
    };

    /* ---------- bootstrap ---------- */

    // Detect if the source is a GIF
    if (src.toLowerCase().endsWith('.gif')) {
      loadGif(src);
    } else {
      sourceImg.onload = () => {
        logoLoaded = true;
        logoMissing = false;
        buildLogoBitmap();
      };
      sourceImg.onerror = () => {
        logoLoaded = false;
        logoMissing = true;
        logoBaseCanvas = null;
        logoMask = null;
        edgeCells = null;
      };
      sourceImg.src = src;
    }

    resize();
    rafId = requestAnimationFrame(frame);

    // Debounce resize to one rAF.
    let resizePending = false;
    const onResize = () => {
      if (resizePending) return;
      resizePending = true;
      requestAnimationFrame(() => {
        resizePending = false;
        resize();
      });
    };
    window.addEventListener("resize", onResize);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
      sourceImg.onload = null;
      sourceImg.onerror = null;
      logoBaseCanvas = null;
      logoMask = null;
      edgeCells = null;
      particles = [];
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-label="W4TH alpine blizzard logo"
      className="block w-full h-full"
      style={{ background: BG_COLOR }}
    />
  );
}
