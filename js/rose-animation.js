/* Photorealistic blooming rose rendered through shimmering colored "Ты•мне•нравишься•" glyphs */
(function (root) {
  'use strict';

  const PHRASE = 'Ты•мне•нравишься•';
  const ROSE_SRC = 'assets/rose.jpg';
  const MONO_STACK = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  const DURATION_MS = 10200; // ~4.6s organic petal bloom + ~3.8s radiant shimmer + ~1.8s smooth fade

  function waitForFont(timeoutMs) {
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    const p = document.fonts.load(`600 12px ${MONO_STACK}`).catch(() => {});
    const t = new Promise((resolve) => setTimeout(resolve, timeoutMs || 400));
    return Promise.race([p, t]);
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Failed to load rose image'));
      img.src = src;
    });
  }

  function clamp01(v) {
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }

  function easeOutCubic(t) {
    const x = 1 - clamp01(t);
    return 1 - x * x * x;
  }

  function easeInOutCubic(t) {
    const x = clamp01(t);
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  }

  // Smooth iridescent color ramp: hot rose -> ruby -> fuchsia orchid -> romantic violet -> blush pink
  function sampleIridescentColor(wave, lum) {
    const stops = [
      [255, 46, 118],   // rose pink
      [224, 30, 96],    // deep crimson rose
      [217, 70, 239],   // orchid fuchsia
      [168, 85, 247],   // luminous violet
      [244, 114, 182],  // soft blush rose
    ];
    const scaled = (((wave % 1) + 1) % 1) * stops.length;
    const i0 = Math.floor(scaled);
    const i1 = (i0 + 1) % stops.length;
    const frac = scaled - i0;
    const c0 = stops[i0];
    const c1 = stops[i1];

    let r = c0[0] + (c1[0] - c0[0]) * frac;
    let g = c0[1] + (c1[1] - c0[1]) * frac;
    let b = c0[2] + (c1[2] - c0[2]) * frac;

    const depth = Math.pow(lum, 0.92);
    r *= depth * 1.12;
    g *= depth * 1.04;
    b *= depth * 1.12;

    if (lum > 0.68) {
      const pearl = Math.min(0.65, (lum - 0.68) * 1.9);
      r += (255 - r) * pearl;
      g += (232 - g) * pearl;
      b += (255 - b) * pearl;
    }

    return [
      r < 0 ? 0 : r > 255 ? 255 : r,
      g < 0 ? 0 : g > 255 ? 255 : g,
      b < 0 ? 0 : b > 255 ? 255 : b,
    ];
  }

  class RoseGlyphAnimation {
    constructor(canvas, options) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.onComplete = options && typeof options.onComplete === 'function' ? options.onComplete : () => {};

      this.sampleCanvas = document.createElement('canvas');
      this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });

      this.colorCanvas = document.createElement('canvas');
      this.colorCtx = this.colorCanvas.getContext('2d');
      this.colorImgData = null;

      this.atlasCanvas = document.createElement('canvas');
      this.atlasCtx = this.atlasCanvas.getContext('2d');

      this.maskCanvas = document.createElement('canvas');
      this.maskCtx = this.maskCanvas.getContext('2d');

      this.digitCanvas = document.createElement('canvas');
      this.digitCtx = this.digitCanvas.getContext('2d');

      this.glowTightCanvas = document.createElement('canvas');
      this.glowTightCtx = this.glowTightCanvas.getContext('2d');

      this.glowWideCanvas = document.createElement('canvas');
      this.glowWideCtx = this.glowWideCanvas.getContext('2d');

      this.chars = Array.from(PHRASE);
      this.uniqueChars = Array.from(new Set(this.chars));
      this.charIndex = new Map();
      this.uniqueChars.forEach((ch, idx) => this.charIndex.set(ch, idx));

      this.roseImg = null;
      this.viewW = 0;
      this.viewH = 0;
      this.dpr = 1;
      this.cols = 0;
      this.rows = 0;
      this.cellWpx = 8;
      this.cellHpx = 11;
      this.gridW = 0;
      this.gridH = 0;
      this.drawX = 0;
      this.drawY = 0;

      this.rafId = 0;
      this.startTime = 0;
      this.destroyed = false;
      this.completed = false;

      this.onResize = this.onResize.bind(this);
      this.tick = this.tick.bind(this);

      window.addEventListener('resize', this.onResize);
      this.clearSurface();
    }

    clearSurface() {
      const ctx = this.ctx;
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }

    onResize() {
      if (this.destroyed) return;
      const w = Math.max(1, Math.round(window.innerWidth));
      const h = Math.max(1, Math.round(window.innerHeight));
      const dpr = Math.min(2, window.devicePixelRatio || 1);

      if (w === this.viewW && h === this.viewH && dpr === this.dpr && this.cols > 0) {
        return;
      }

      this.viewW = w;
      this.viewH = h;
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.clearSurface();

      const fitSide = Math.min(w * 0.96, h * 0.9, 780);
      // High enough density for unmistakable real rose folds + crisp readable Russian letters
      const targetCols = w < 460 ? 64 : (w < 780 ? 84 : 102);
      const approxCellW = Math.max(5.2, Math.min(8.6, fitSide / targetCols));
      const approxCellH = approxCellW * 1.36;

      this.cellWpx = Math.max(5, Math.round(approxCellW * dpr));
      this.cellHpx = Math.max(7, Math.round(approxCellH * dpr));

      this.cols = Math.max(40, Math.floor((fitSide * dpr) / this.cellWpx));
      this.rows = Math.max(30, Math.floor((fitSide * dpr) / this.cellHpx));

      this.gridW = this.cols * this.cellWpx;
      this.gridH = this.rows * this.cellHpx;
      this.drawX = Math.round((this.canvas.width - this.gridW) / 2);
      this.drawY = Math.round((this.canvas.height - this.gridH) / 2);

      this.sampleCanvas.width = this.cols;
      this.sampleCanvas.height = this.rows;

      this.colorCanvas.width = this.cols;
      this.colorCanvas.height = this.rows;
      this.colorImgData = this.colorCtx.createImageData(this.cols, this.rows);

      this.digitCanvas.width = this.gridW;
      this.digitCanvas.height = this.gridH;

      this.glowTightCanvas.width = Math.max(48, Math.round(this.cols * 2));
      this.glowTightCanvas.height = Math.max(36, Math.round(this.rows * 2));

      this.glowWideCanvas.width = Math.max(24, Math.round(this.cols * 0.9));
      this.glowWideCanvas.height = Math.max(18, Math.round(this.rows * 0.9));

      this.buildAtlas();
      this.buildMask();
    }

    buildAtlas() {
      const cw = this.cellWpx;
      const ch = this.cellHpx;
      const list = this.uniqueChars;

      this.atlasCanvas.width = cw * list.length;
      this.atlasCanvas.height = ch;

      const pen = this.atlasCtx;
      pen.clearRect(0, 0, this.atlasCanvas.width, ch);
      const fontSize = Math.max(6, Math.round(ch * 0.9));
      pen.font = `600 ${fontSize}px ${MONO_STACK}`;
      pen.textAlign = 'center';
      pen.textBaseline = 'middle';
      pen.fillStyle = '#ffffff';

      const midY = ch / 2 + Math.round(0.35 * this.dpr);
      for (let i = 0; i < list.length; i++) {
        pen.fillText(list[i], cw * i + cw * 0.5, midY);
      }
    }

    buildMask() {
      this.maskCanvas.width = this.gridW;
      this.maskCanvas.height = this.gridH;
      const mCtx = this.maskCtx;
      mCtx.clearRect(0, 0, this.gridW, this.gridH);

      const cw = this.cellWpx;
      const ch = this.cellHpx;
      const phraseLen = this.chars.length;

      for (let y = 0; y < this.rows; y++) {
        const rowShift = (y * 5 + Math.floor(Math.sin(y * 1.9) * 3) + phraseLen * 4) % phraseLen;
        for (let x = 0; x < this.cols; x++) {
          const chChar = this.chars[(x + rowShift) % phraseLen];
          const gIdx = this.charIndex.get(chChar) || 0;
          mCtx.drawImage(this.atlasCanvas, gIdx * cw, 0, cw, ch, x * cw, y * ch, cw, ch);
        }
      }
    }

    renderFrame(elapsedMs) {
      if (!this.roseImg) return;
      const sec = elapsedMs / 1000;

      // 1. Organic blooming motion: gentle scale-in & subtle living swirl
      const bloomT = easeOutCubic(Math.min(1, elapsedMs / 4600));
      const scale = 0.84 + 0.16 * bloomT + Math.sin(sec * 1.15) * 0.015;
      const rot = -0.14 * (1 - bloomT) + Math.sin(sec * 0.55) * 0.032;

      // 2. Fade envelopes: petals bloom out radially from center bud, then dissolve gently into black
      const revealRadius = bloomT * 0.62;
      const fadeIn = easeOutCubic(Math.min(1, elapsedMs / 550));
      const fadeOut = elapsedMs > 8300 ? 1 - easeInOutCubic((elapsedMs - 8300) / 1900) : 1;
      const masterAlpha = fadeIn * fadeOut;

      // Sample real studio macro rose photo proportionally into cols x rows grid
      const cols = this.cols;
      const rows = this.rows;
      const sCtx = this.sampleCtx;
      sCtx.fillStyle = '#000000';
      sCtx.fillRect(0, 0, cols, rows);

      // Fit square photo inside non-square cell grid without stretching!
      const gridPxW = this.gridW;
      const gridPxH = this.gridH;
      const side = Math.min(gridPxW, gridPxH) * 1.06 * scale;
      const drawW = (side / gridPxW) * cols;
      const drawH = (side / gridPxH) * rows;

      sCtx.save();
      sCtx.translate(cols / 2, rows / 2);
      sCtx.rotate(rot);
      sCtx.drawImage(this.roseImg, -drawW / 2, -drawH / 2, drawW, drawH);
      sCtx.restore();

      const raw = sCtx.getImageData(0, 0, cols, rows).data;
      const out = this.colorImgData.data;
      const invCols = 1 / Math.max(1, cols);
      const invRows = 1 / Math.max(1, rows);
      const timeShift = sec * 0.22;

      for (let y = 0; y < rows; y++) {
        const ny = y * invRows - 0.5;
        for (let x = 0; x < cols; x++) {
          const i = (y * cols + x) * 4;
          const rIn = raw[i];
          const gIn = raw[i + 1];
          const bIn = raw[i + 2];
          const lumRaw = (0.299 * rIn + 0.587 * gIn + 0.114 * bIn) / 255;

          if (lumRaw < 0.055) {
            out[i] = 0;
            out[i + 1] = 0;
            out[i + 2] = 0;
            out[i + 3] = 0;
            continue;
          }

          const nx = x * invCols - 0.5;
          const dist = Math.sqrt(nx * nx + ny * ny);
          const angle = Math.atan2(ny, nx);

          // Soft petal-shaped radial bloom reveal (not a rigid flat circle)
          const petalEdge = revealRadius + Math.sin(angle * 6 + sec * 0.6) * 0.032 + Math.cos(angle * 4 - sec * 0.4) * 0.02;
          const revealMask = clamp01((petalEdge - dist) / 0.16);
          if (revealMask <= 0.005) {
            out[i] = 0;
            out[i + 1] = 0;
            out[i + 2] = 0;
            out[i + 3] = 0;
            continue;
          }

          // Enhance velvet petal separation while keeping bright rims radiant
          const lum = Math.pow(lumRaw, 1.04);
          const wave = dist * 1.3 + (angle / (Math.PI * 2)) * 0.35 + (nx * 0.42 - ny * 0.34) - timeShift;
          const rgb = sampleIridescentColor(wave, lum);

          // Delicate traveling shimmer glint along curled petal edges
          const glint = Math.pow(Math.max(0, Math.sin(dist * 14 - sec * 3.0 + angle * 2)), 7) * lum * 0.48;
          out[i] = Math.min(255, rgb[0] + glint * 255);
          out[i + 1] = Math.min(255, rgb[1] + glint * 225);
          out[i + 2] = Math.min(255, rgb[2] + glint * 255);

          let alpha = (lumRaw - 0.055) / 0.15;
          if (alpha > 1) alpha = 1;
          alpha = alpha * alpha * (3 - 2 * alpha);
          out[i + 3] = Math.round(alpha * revealMask * masterAlpha * 255);
        }
      }

      this.colorCtx.putImageData(this.colorImgData, 0, 0);

      // Mask crisp "Ты•мне•нравишься•" letters out of the rose luminance & iridescent colors
      const dCtx = this.digitCtx;
      dCtx.globalCompositeOperation = 'source-over';
      dCtx.imageSmoothingEnabled = false;
      dCtx.clearRect(0, 0, this.gridW, this.gridH);
      dCtx.drawImage(this.colorCanvas, 0, 0, this.gridW, this.gridH);
      dCtx.globalCompositeOperation = 'destination-in';
      dCtx.drawImage(this.maskCanvas, 0, 0, this.gridW, this.gridH);

      // Smooth multi-radius phosphor glow on pure black
      const gtCtx = this.glowTightCtx;
      gtCtx.imageSmoothingEnabled = true;
      gtCtx.clearRect(0, 0, this.glowTightCanvas.width, this.glowTightCanvas.height);
      gtCtx.drawImage(this.digitCanvas, 0, 0, this.glowTightCanvas.width, this.glowTightCanvas.height);

      const gwCtx = this.glowWideCtx;
      gwCtx.imageSmoothingEnabled = true;
      gwCtx.clearRect(0, 0, this.glowWideCanvas.width, this.glowWideCanvas.height);
      gwCtx.drawImage(this.glowTightCanvas, 0, 0, this.glowWideCanvas.width, this.glowWideCanvas.height);

      const ctx = this.ctx;
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

      ctx.imageSmoothingEnabled = true;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.56;
      ctx.drawImage(this.glowWideCanvas, this.drawX, this.drawY, this.gridW, this.gridH);

      ctx.globalAlpha = 0.66;
      ctx.drawImage(this.glowTightCanvas, this.drawX, this.drawY, this.gridW, this.gridH);

      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(this.digitCanvas, this.drawX, this.drawY, this.gridW, this.gridH);
    }

    tick(now) {
      if (this.destroyed) return;
      const elapsed = Math.max(0, now - this.startTime);
      this.renderFrame(elapsed);

      if (elapsed >= DURATION_MS) {
        if (!this.completed) {
          this.completed = true;
          this.clearSurface();
          this.onComplete();
        }
        return;
      }

      this.rafId = requestAnimationFrame(this.tick);
    }

    async start() {
      const [, img] = await Promise.all([waitForFont(400), loadImage(ROSE_SRC)]);
      if (this.destroyed) return;
      this.roseImg = img;
      this.completed = false;
      this.onResize();
      this.startTime = performance.now();
      this.rafId = requestAnimationFrame(this.tick);
    }

    destroy() {
      this.destroyed = true;
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
      window.removeEventListener('resize', this.onResize);
    }
  }

  root.RoseGlyphAnimation = RoseGlyphAnimation;
})(window);
