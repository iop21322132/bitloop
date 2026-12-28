/* High-FPS colored binary digit (0 / 1) Canvas renderer for video, GIF, and animated WebP */
(function (root) {
  'use strict';

  const MONO_STACK = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

  function waitForFont(timeoutMs) {
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    const load = document.fonts.load(`600 12px ${MONO_STACK}`).catch(() => {});
    const timer = new Promise((resolve) => setTimeout(resolve, timeoutMs || 350));
    return Promise.race([load, timer]);
  }

  function guessKind(name, mime) {
    const m = String(mime || '').toLowerCase();
    const n = String(name || '').toLowerCase();
    if (m === 'image/gif' || n.endsWith('.gif')) return 'gif';
    if (m === 'image/webp' || n.endsWith('.webp')) return 'webp';
    return 'video';
  }

  function guessMime(name, kind, mime) {
    if (mime) return mime;
    const n = String(name || '').toLowerCase();
    if (kind === 'gif' || n.endsWith('.gif')) return 'image/gif';
    if (kind === 'webp' || n.endsWith('.webp')) return 'image/webp';
    if (n.endsWith('.webm')) return 'video/webm';
    if (n.endsWith('.mov')) return 'video/quicktime';
    if (n.endsWith('.ogv')) return 'video/ogg';
    return 'video/mp4';
  }

  class BinaryRenderer {
    constructor(canvas, options) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.options = Object.assign(
        {
          compact: false,
          fillRatio: 0.94,
          cellAspect: 0.68,
          flipIntervalMs: 105,
          flipShare: 0.05,
          fixedSize: null,
          dpr: 0,
          highRes: false,
          customTexts: [],
        },
        options || {}
      );

      // Offscreen buffers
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

      // Grid state
      this.viewW = 0;
      this.viewH = 0;
      this.dpr = 1;
      this.cols = 0;
      this.rows = 0;
      this.cellW = 8;
      this.cellH = 11;
      this.gridW = 0;
      this.gridH = 0;
      this.drawX = 0;
      this.drawY = 0;
      this.bits = new Uint8Array(0);
      this.glyphs = new Uint16Array(0);
      this.maskReady = false;
      this.customTexts = [];
      this.customSig = '';
      this.glyphMode = 'single';
      this.tokens = [['0'], ['1']];
      this.uniqueChars = ['0', '1'];
      this.charIndex = new Map([['0', 0], ['1', 1]]);
      this.configureGlyphSet(this.options.customTexts);

      // Media state
      this.mediaKind = '';
      this.mediaW = 0;
      this.mediaH = 0;
      this.duration = 0;
      this.video = null;
      this.frames = null; // [{ canvas, delay }]
      this.frameIndex = 0;
      this.frameElapsed = 0;
      this.staticImage = null;
      this.objectUrl = null;
      this.destroyed = false;
      this.loadToken = 0;

      // Loop state
      this.rafId = 0;
      this.rvfcId = 0;
      this.lastTick = 0;
      this.lastFlip = 0;
      this.videoDirty = true;
      this.hasRenderedOnce = false;
      this.paused = false;

      // Precompute gamma lookup table (0..255) for vivid midtones on pure black
      this.gammaLut = new Uint8Array(256);
      for (let i = 0; i < 256; i++) {
        this.gammaLut[i] = Math.min(255, Math.round(Math.pow(i / 255, 0.76) * 255));
      }

      this.onResize = this.onResize.bind(this);
      this.tick = this.tick.bind(this);

      if (!this.options.fixedSize) {
        if (typeof ResizeObserver !== 'undefined') {
          this.resizeObserver = new ResizeObserver(this.onResize);
          this.resizeObserver.observe(this.canvas);
        }
        window.addEventListener('resize', this.onResize);
      }
      this.clearSurface();
    }

    clearSurface() {
      const ctx = this.ctx;
      if (!ctx) return;
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }

    onResize() {
      if (this.destroyed) return;
      let w;
      let h;
      let dpr;

      if (this.options.fixedSize) {
        w = Math.max(2, Math.round(this.options.fixedSize.width));
        h = Math.max(2, Math.round(this.options.fixedSize.height));
        dpr = this.options.dpr || 1;
      } else {
        const rect = this.canvas.getBoundingClientRect();
        w = Math.max(1, Math.round(rect.width));
        h = Math.max(1, Math.round(rect.height));
        dpr = this.options.dpr || Math.min(2, window.devicePixelRatio || 1);
      }

      if (w === this.viewW && h === this.viewH && dpr === this.dpr && this.maskReady) {
        return;
      }

      this.viewW = w;
      this.viewH = h;
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.clearSurface();

      if (this.mediaW > 0 && this.mediaH > 0) {
        this.rebuildGrid();
        this.videoDirty = true;
        if (this.hasRenderedOnce) {
          const src = this.getCurrentSource();
          if (src) this.renderSource(src);
        }
      }
    }

    rebuildGrid() {
      if (!this.viewW || !this.viewH || !this.mediaW || !this.mediaH) return;

      const fill = this.options.fillRatio;
      const availW = Math.max(64, this.viewW * fill);
      const availH = Math.max(64, this.viewH * fill);
      const aspect = this.mediaW / this.mediaH;

      let fitW = availW;
      let fitH = fitW / aspect;
      if (fitH > availH) {
        fitH = availH;
        fitW = fitH * aspect;
      }

      const targetBudget = this.options.highRes
        ? 16500
        : this.options.compact
          ? 5100
          : (this.viewW < 640 ? 8500 : 11500);
      const minCellH = this.options.highRes ? 8.5 : 6.5;
      const maxCellH = this.options.highRes ? 11 : 9;
      const cAspect = this.options.cellAspect;
      const dpr = this.dpr;

      let cellH = Math.sqrt((fitW * fitH) / (targetBudget * cAspect));
      cellH = Math.max(minCellH, Math.min(maxCellH, cellH));
      let cellW = cellH * cAspect;

      this.cellHpx = Math.max(6, Math.round(cellH * dpr));
      this.cellWpx = Math.max(4, Math.round(Math.max(4, cellW) * dpr));
      this.cellW = this.cellWpx / dpr;
      this.cellH = this.cellHpx / dpr;

      let cols = Math.max(24, Math.floor((fitW * dpr) / this.cellWpx));
      let rows = Math.max(18, Math.floor((fitH * dpr) / this.cellHpx));

      // Hard safety caps for ultra-wide or super-tall clips
      if (cols > 192) {
        const s = cols / 192;
        cols = 192;
        rows = Math.max(14, Math.round(rows / s));
      }
      if (rows > 140) {
        const s = rows / 140;
        rows = 140;
        cols = Math.max(18, Math.round(cols / s));
      }

      cols = Math.max(16, Math.min(cols, Math.floor((availW * dpr) / this.cellWpx)));
      rows = Math.max(12, Math.min(rows, Math.floor((availH * dpr) / this.cellHpx)));
      this.cols = cols;
      this.rows = rows;
      this.gridW = cols * this.cellWpx;
      this.gridH = rows * this.cellHpx;
      this.drawX = Math.round((this.canvas.width - this.gridW) / 2);
      this.drawY = Math.round((this.canvas.height - this.gridH) / 2);

      this.sampleCanvas.width = cols;
      this.sampleCanvas.height = rows;

      this.colorCanvas.width = cols;
      this.colorCanvas.height = rows;
      this.colorImgData = this.colorCtx.createImageData(cols, rows);

      this.digitCanvas.width = this.gridW;
      this.digitCanvas.height = this.gridH;

      this.glowTightCanvas.width = Math.max(24, Math.min(480, Math.round(cols * 1.4)));
      this.glowTightCanvas.height = Math.max(24, Math.min(360, Math.round(rows * 1.4)));

      this.glowWideCanvas.width = Math.max(16, Math.round(cols * 0.55));
      this.glowWideCanvas.height = Math.max(16, Math.round(rows * 0.55));

      this.buildAtlas();
      this.initMask();
    }

    configureGlyphSet(list) {
      const cleaned = Array.isArray(list)
        ? list
            .map((s) => Array.from(String(s || '').trim()).slice(0, 40).join(''))
            .filter((s) => s.length > 0)
            .slice(0, 2)
        : [];
      const sig = cleaned.join('\u0000');
      if (sig === this.customSig) return false;
      this.customSig = sig;
      this.customTexts = cleaned;

      if (!cleaned.length) {
        this.glyphMode = 'single';
        this.tokens = [['0'], ['1']];
      } else if (cleaned.every((s) => Array.from(s).length === 1)) {
        this.glyphMode = 'single';
        this.tokens = cleaned.map((s) => Array.from(s));
      } else {
        this.glyphMode = 'phrase';
        this.tokens = cleaned.map((s) => {
          const chars = Array.from(s);
          // Single trailing space separates consecutive repeats cleanly while preserving exact text
          if (chars[chars.length - 1] !== ' ') chars.push(' ');
          return chars;
        });
      }

      const unique = [];
      const index = new Map();
      for (let t = 0; t < this.tokens.length; t++) {
        const arr = this.tokens[t];
        for (let c = 0; c < arr.length; c++) {
          const ch = arr[c];
          if (!index.has(ch)) {
            index.set(ch, unique.length);
            unique.push(ch);
          }
        }
      }
      if (!unique.length) {
        unique.push('0', '1');
        index.set('0', 0);
        index.set('1', 1);
      }
      this.uniqueChars = unique;
      this.charIndex = index;
      return true;
    }

    setCustomTexts(list) {
      if (!this.configureGlyphSet(list)) return;
      if (this.maskReady) {
        this.buildAtlas();
        this.initMask();
        const src = this.getCurrentSource();
        if (src) this.renderSource(src);
      }
    }

    buildAtlas() {
      const cw = this.cellWpx;
      const ch = this.cellHpx;
      const chars = this.uniqueChars;
      this.atlasCanvas.width = Math.max(cw, cw * chars.length);
      this.atlasCanvas.height = ch;

      const pen = this.atlasCtx;
      pen.clearRect(0, 0, this.atlasCanvas.width, ch);
      const fontSize = Math.max(6, Math.round(ch * 0.94));
      pen.font = `600 ${fontSize}px ${MONO_STACK}`;
      pen.textAlign = 'center';
      pen.textBaseline = 'middle';
      pen.fillStyle = '#ffffff';

      // Tiny vertical nudge balances optical center of monospace glyphs
      const midY = ch / 2 + Math.round(0.4 * this.dpr);
      for (let i = 0; i < chars.length; i++) {
        const glyph = chars[i];
        if (glyph !== ' ') {
          pen.fillText(glyph, cw * i + cw * 0.5, midY);
        }
      }
    }

    drawPhraseRow(y, mCtx, cw, ch) {
      const cols = this.cols;
      const tokens = this.tokens;
      const charIndex = this.charIndex;
      const maxLen = tokens.reduce((m, t) => Math.max(m, t.length), 1);

      let x = -Math.floor(Math.random() * maxLen);
      let lastToken = -1;
      while (x < cols) {
        let tIdx = 0;
        if (tokens.length > 1) {
          // Scattered random mix of both phrases without excessive back-to-back repeats
          tIdx = Math.floor(Math.random() * tokens.length);
          if (tIdx === lastToken && Math.random() < 0.45) {
            tIdx = (tIdx + 1) % tokens.length;
          }
          lastToken = tIdx;
        }
        const tok = tokens[tIdx];
        for (let k = 0; k < tok.length; k++, x++) {
          if (x < 0 || x >= cols) continue;
          const gIdx = charIndex.get(tok[k]) || 0;
          this.glyphs[y * cols + x] = gIdx;
          mCtx.drawImage(this.atlasCanvas, gIdx * cw, 0, cw, ch, x * cw, y * ch, cw, ch);
        }
      }
    }

    initMask() {
      const total = this.cols * this.rows;
      this.bits = new Uint8Array(total);
      this.glyphs = new Uint16Array(total);
      this.maskCanvas.width = this.gridW;
      this.maskCanvas.height = this.gridH;
      const mCtx = this.maskCtx;
      mCtx.clearRect(0, 0, this.gridW, this.gridH);

      const cw = this.cellWpx;
      const ch = this.cellHpx;

      if (this.glyphMode === 'phrase') {
        for (let y = 0; y < this.rows; y++) {
          this.drawPhraseRow(y, mCtx, cw, ch);
        }
      } else {
        const count = this.tokens.length;
        let prev = Math.floor(Math.random() * count);
        for (let y = 0; y < this.rows; y++) {
          for (let x = 0; x < this.cols; x++) {
            // Slight horizontal clustering creates natural binary sequences like 100011100
            const pick = count === 1
              ? 0
              : (Math.random() < 0.38 ? prev : Math.floor(Math.random() * count));
            prev = pick;
            const gIdx = this.charIndex.get(this.tokens[pick][0]) || 0;
            const idx = y * this.cols + x;
            this.bits[idx] = pick;
            this.glyphs[idx] = gIdx;
            mCtx.drawImage(this.atlasCanvas, gIdx * cw, 0, cw, ch, x * cw, y * ch, cw, ch);
          }
        }
      }
      this.maskReady = true;
    }

    flipRandomBits() {
      if (!this.maskReady || !this.glyphs.length) return;
      const cw = this.cellWpx;
      const ch = this.cellHpx;
      const mCtx = this.maskCtx;

      if (this.glyphMode === 'phrase') {
        if (this.tokens.length < 2) return;
        // Re-scatter 2 random rows with fresh complete phrases so text stays crisp and readable
        const rowsToShift = Math.max(1, Math.min(3, Math.round(this.rows * 0.03)));
        for (let r = 0; r < rowsToShift; r++) {
          const y = Math.floor(Math.random() * this.rows);
          mCtx.clearRect(0, y * ch, this.gridW, ch);
          this.drawPhraseRow(y, mCtx, cw, ch);
        }
        return;
      }

      if (this.tokens.length < 2) return;
      const total = this.bits.length;
      const flips = Math.max(8, Math.round(total * this.options.flipShare));
      const count = this.tokens.length;

      for (let i = 0; i < flips; i++) {
        const idx = Math.floor(Math.random() * total);
        const nextTok = (this.bits[idx] + 1) % count;
        this.bits[idx] = nextTok;
        const gIdx = this.charIndex.get(this.tokens[nextTok][0]) || 0;
        this.glyphs[idx] = gIdx;
        const x = idx % this.cols;
        const y = (idx - x) / this.cols;
        const px = x * cw;
        const py = y * ch;
        mCtx.clearRect(px, py, cw, ch);
        mCtx.drawImage(this.atlasCanvas, gIdx * cw, 0, cw, ch, px, py, cw, ch);
      }
    }

    renderSource(source) {
      if (!this.maskReady || !source || !this.cols || !this.rows) return;

      const cols = this.cols;
      const rows = this.rows;
      const sCtx = this.sampleCtx;
      sCtx.clearRect(0, 0, cols, rows);
      try {
        sCtx.drawImage(source, 0, 0, cols, rows);
      } catch (_) {
        return;
      }

      let raw;
      try {
        raw = sCtx.getImageData(0, 0, cols, rows).data;
      } catch (_) {
        return;
      }

      const out = this.colorImgData.data;
      const lut = this.gammaLut;
      const satBoost = 1.42;
      const lowCut = 0.024;
      const highCut = 0.11;
      const spanInv = 1 / (highCut - lowCut);

      for (let i = 0; i < raw.length; i += 4) {
        const aIn = raw[i + 3] / 255;
        if (aIn < 0.05) {
          out[i] = 0;
          out[i + 1] = 0;
          out[i + 2] = 0;
          out[i + 3] = 0;
          continue;
        }

        let r = raw[i];
        let g = raw[i + 1];
        let b = raw[i + 2];

        const lum = ((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255) * aIn;
        if (lum <= lowCut) {
          out[i] = 0;
          out[i + 1] = 0;
          out[i + 2] = 0;
          out[i + 3] = 0;
          continue;
        }

        let fade = (lum - lowCut) * spanInv;
        if (fade > 1) fade = 1;
        fade = fade * fade * (3 - 2 * fade);

        // Lift midtones first, then boost saturation so hues stay lush and glowing
        r = lut[r];
        g = lut[g];
        b = lut[b];

        const lum255 = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = lum255 + (r - lum255) * satBoost;
        g = lum255 + (g - lum255) * satBoost;
        b = lum255 + (b - lum255) * satBoost;

        r = r < 0 ? 0 : r > 255 ? 255 : r;
        g = g < 0 ? 0 : g > 255 ? 255 : g;
        b = b < 0 ? 0 : b > 255 ? 255 : b;

        if (lum > 0.76) {
          const hot = Math.min(0.24, (lum - 0.76) * 0.95);
          r += (255 - r) * hot;
          g += (255 - g) * hot;
          b += (255 - b) * hot;
        }

        out[i] = r;
        out[i + 1] = g;
        out[i + 2] = b;
        out[i + 3] = Math.round(fade * aIn * 255);
      }

      this.colorCtx.putImageData(this.colorImgData, 0, 0);

      // Mask crisp binary digits out of exact per-cell color blocks
      const dCtx = this.digitCtx;
      dCtx.globalCompositeOperation = 'source-over';
      dCtx.imageSmoothingEnabled = false;
      dCtx.clearRect(0, 0, this.gridW, this.gridH);
      dCtx.drawImage(this.colorCanvas, 0, 0, this.gridW, this.gridH);
      dCtx.globalCompositeOperation = 'destination-in';
      dCtx.drawImage(this.maskCanvas, 0, 0, this.gridW, this.gridH);

      // Fast multi-radius optical bloom (no ctx.filter, works identically in Safari/Chrome/Firefox)
      const gtCtx = this.glowTightCtx;
      gtCtx.imageSmoothingEnabled = true;
      gtCtx.clearRect(0, 0, this.glowTightCanvas.width, this.glowTightCanvas.height);
      gtCtx.drawImage(this.digitCanvas, 0, 0, this.glowTightCanvas.width, this.glowTightCanvas.height);

      const gwCtx = this.glowWideCtx;
      gwCtx.imageSmoothingEnabled = true;
      gwCtx.clearRect(0, 0, this.glowWideCanvas.width, this.glowWideCanvas.height);
      gwCtx.drawImage(this.glowTightCanvas, 0, 0, this.glowWideCanvas.width, this.glowWideCanvas.height);

      // Composite final frame onto pure black
      const ctx = this.ctx;
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

      ctx.imageSmoothingEnabled = true;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.62;
      ctx.drawImage(this.glowWideCanvas, this.drawX, this.drawY, this.gridW, this.gridH);

      ctx.globalAlpha = 0.72;
      ctx.drawImage(this.glowTightCanvas, this.drawX, this.drawY, this.gridW, this.gridH);

      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(this.digitCanvas, this.drawX, this.drawY, this.gridW, this.gridH);

      this.hasRenderedOnce = true;
    }

    getCurrentSource() {
      if (this.video && this.video.readyState >= 2) return this.video;
      if (this.frames && this.frames.length) return this.frames[this.frameIndex].canvas;
      if (this.staticImage && this.staticImage.complete) return this.staticImage;
      return null;
    }

    startLoop() {
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.lastTick = performance.now();
      this.lastFlip = this.lastTick;
      this.rafId = requestAnimationFrame(this.tick);
    }

    scheduleVideoFrameCallback() {
      if (!this.video || typeof this.video.requestVideoFrameCallback !== 'function') return;
      const onFrame = () => {
        if (this.destroyed || !this.video) return;
        this.videoDirty = true;
        this.rvfcId = this.video.requestVideoFrameCallback(onFrame);
      };
      this.rvfcId = this.video.requestVideoFrameCallback(onFrame);
    }

    tick(now) {
      if (this.destroyed) return;
      this.rafId = requestAnimationFrame(this.tick);
      if (this.paused) return;

      const dt = Math.min(200, Math.max(0, now - this.lastTick));
      this.lastTick = now;

      let bitsChanged = false;
      const interval = this.glyphMode === 'phrase' ? 520 : this.options.flipIntervalMs;
      if (now - this.lastFlip >= interval) {
        this.lastFlip = now;
        this.flipRandomBits();
        bitsChanged = true;
      }

      if (this.video) {
        if (this.video.readyState >= 2) {
          const hasRvfc = typeof this.video.requestVideoFrameCallback === 'function';
          if (!hasRvfc || this.videoDirty || bitsChanged || !this.hasRenderedOnce) {
            this.videoDirty = false;
            this.renderSource(this.video);
          }
        }
        return;
      }

      if (this.frames && this.frames.length) {
        let frameChanged = false;
        if (this.frames.length > 1) {
          this.frameElapsed += dt;
          let guard = 0;
          while (this.frameElapsed >= this.frames[this.frameIndex].delay && guard < 12) {
            this.frameElapsed -= this.frames[this.frameIndex].delay;
            this.frameIndex = (this.frameIndex + 1) % this.frames.length;
            frameChanged = true;
            guard++;
          }
        }
        if (frameChanged || bitsChanged || !this.hasRenderedOnce) {
          this.renderSource(this.frames[this.frameIndex].canvas);
        }
        return;
      }

      if (this.staticImage && this.staticImage.complete && (bitsChanged || !this.hasRenderedOnce)) {
        this.renderSource(this.staticImage);
      }
    }

    stopMedia() {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
      if (this.video) {
        if (this.rvfcId && typeof this.video.cancelVideoFrameCallback === 'function') {
          try { this.video.cancelVideoFrameCallback(this.rvfcId); } catch (_) {}
        }
        this.rvfcId = 0;
        try {
          this.video.pause();
          this.video.removeAttribute('src');
          this.video.load();
        } catch (_) {}
        this.video = null;
      }
      if (this.objectUrl) {
        try { URL.revokeObjectURL(this.objectUrl); } catch (_) {}
        this.objectUrl = null;
      }
      this.frames = null;
      this.frameIndex = 0;
      this.frameElapsed = 0;
      this.staticImage = null;
      this.mediaW = 0;
      this.mediaH = 0;
      this.duration = 0;
      this.hasRenderedOnce = false;
      this.maskReady = false;
    }

    // Prepare grid and mask for an external frame source (used by MP4 exporter)
    prepareManual(mediaW, mediaH) {
      this.mediaW = Math.max(1, mediaW);
      this.mediaH = Math.max(1, mediaH);
      this.onResize();
      this.rebuildGrid();
    }

    async loadFromFile(file) {
      const url = URL.createObjectURL(file);
      const kind = guessKind(file.name, file.type);
      const mimeType = guessMime(file.name, kind, file.type);
      const meta = await this.loadInternal(url, { kind, mimeType, file, ownsObjectUrl: true });
      return meta;
    }

    async loadFromUrl(url, info) {
      const opts = info || {};
      const kind = opts.kind || guessKind(url, opts.mimeType);
      const mimeType = guessMime(url, kind, opts.mimeType);
      return this.loadInternal(url, { kind, mimeType, ownsObjectUrl: false });
    }

    async loadInternal(url, opts) {
      const token = ++this.loadToken;
      this.stopMedia();
      if (opts.ownsObjectUrl) this.objectUrl = url;
      this.mediaKind = opts.kind;

      await waitForFont(350);
      if (this.destroyed || token !== this.loadToken) return null;

      if (opts.kind === 'video') {
        const meta = await this.loadVideo(url, token);
        return meta;
      }

      const buf = opts.file
        ? await opts.file.arrayBuffer()
        : await fetch(url, { cache: 'force-cache' }).then((r) => {
            if (!r.ok) throw new Error('Не удалось загрузить файл');
            return r.arrayBuffer();
          });

      if (this.destroyed || token !== this.loadToken) return null;

      // 1. Try native WebCodecs ImageDecoder for GIF / animated WebP
      if (typeof root.ImageDecoder === 'function') {
        try {
          const decoded = await this.decodeWithImageDecoder(buf, opts.mimeType, token);
          if (this.destroyed || token !== this.loadToken) return null;
          if (decoded && decoded.frames.length) {
            this.frames = decoded.frames;
            this.mediaW = decoded.width;
            this.mediaH = decoded.height;
            this.duration = decoded.duration;
            this.onResize();
            this.rebuildGrid();
            this.startLoop();
            return this.getMetadata();
          }
        } catch (_) {
          // Fall through cleanly to JS GIF decoder or static image
        }
      }

      // 2. Universal pure-JS GIF decoder fallback (Safari, older Firefox, WebViews)
      if (opts.kind === 'gif' && root.BitloopGifDecoder) {
        const decoded = root.BitloopGifDecoder.decode(buf, { maxSide: 360 });
        if (this.destroyed || token !== this.loadToken) return null;
        this.frames = decoded.frames;
        this.mediaW = decoded.width;
        this.mediaH = decoded.height;
        this.duration = decoded.frames.reduce((s, f) => s + f.delay, 0) / 1000;
        this.onResize();
        this.rebuildGrid();
        this.startLoop();
        return this.getMetadata();
      }

      // 3. Fallback static image (e.g. static WebP on browser without ImageDecoder)
      return this.loadStaticImage(url, token);
    }

    async decodeWithImageDecoder(arrayBuffer, mimeType, token) {
      const supported = await root.ImageDecoder.isTypeSupported(mimeType).catch(() => false);
      if (!supported) throw new Error('Unsupported by ImageDecoder');

      const decoder = new root.ImageDecoder({
        data: arrayBuffer.slice(0),
        type: mimeType,
      });

      await decoder.tracks.ready;
      const track = decoder.tracks.selectedTrack;
      const frameCount = Math.min(600, track ? track.frameCount || 1 : 1);

      const frames = [];
      let width = 0;
      let height = 0;
      let totalMs = 0;

      for (let i = 0; i < frameCount; i++) {
        if (this.destroyed || token !== this.loadToken) {
          decoder.close();
          return null;
        }
        const res = await decoder.decode({ frameIndex: i });
        const img = res.image;
        if (!width || !height) {
          width = img.displayWidth || img.codedWidth;
          height = img.displayHeight || img.codedHeight;
        }

        const scale = Math.min(1, 360 / Math.max(width, height));
        const fw = Math.max(1, Math.round(width * scale));
        const fh = Math.max(1, Math.round(height * scale));
        const fc = document.createElement('canvas');
        fc.width = fw;
        fc.height = fh;
        const fCtx = fc.getContext('2d');
        fCtx.drawImage(img, 0, 0, fw, fh);

        const rawDelayMs = img.duration ? img.duration / 1000 : 100;
        const delay = rawDelayMs <= 16 ? 100 : rawDelayMs;
        totalMs += delay;
        img.close();

        frames.push({ canvas: fc, delay });
      }

      decoder.close();
      return { width, height, frames, duration: totalMs / 1000 };
    }

    loadStaticImage(url, token) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          if (this.destroyed || token !== this.loadToken) return resolve(null);
          this.staticImage = img;
          this.mediaW = img.naturalWidth || 1;
          this.mediaH = img.naturalHeight || 1;
          this.duration = 0;
          this.onResize();
          this.rebuildGrid();
          this.startLoop();
          resolve(this.getMetadata());
        };
        img.onerror = () => reject(new Error('Не удалось декодировать изображение'));
        img.src = url;
      });
    }

    loadVideo(url, token) {
      return new Promise((resolve, reject) => {
        const video = document.createElement('video');
        video.muted = true;
        video.defaultMuted = true;
        video.loop = true;
        video.playsInline = true;
        video.setAttribute('playsinline', '');
        video.setAttribute('webkit-playsinline', '');
        video.setAttribute('muted', '');
        video.preload = 'auto';
        if (!String(url).startsWith('blob:')) {
          video.crossOrigin = 'anonymous';
        }

        let settled = false;

        const onReady = () => {
          if (settled) return;
          settled = true;
          if (this.destroyed || token !== this.loadToken) {
            try { video.removeAttribute('src'); video.load(); } catch (_) {}
            return resolve(null);
          }
          this.video = video;
          this.mediaW = video.videoWidth || 1;
          this.mediaH = video.videoHeight || 1;
          this.duration = Number.isFinite(video.duration) ? video.duration : 0;
          this.videoDirty = true;

          this.onResize();
          this.rebuildGrid();
          this.scheduleVideoFrameCallback();
          this.startLoop();

          const p = video.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
          resolve(this.getMetadata());
        };

        const onError = () => {
          if (settled) return;
          settled = true;
          reject(new Error('Не удалось воспроизвести видео в браузере'));
        };

        video.addEventListener('loadeddata', onReady, { once: true });
        video.addEventListener('error', onError, { once: true });
        video.src = url;
        video.load();
      });
    }

    hasAudioTrack() {
      const v = this.video;
      if (!v) return false;
      if (typeof v.mozHasAudio === 'boolean') return v.mozHasAudio;
      if (typeof v.webkitAudioDecodedByteCount === 'number' && v.webkitAudioDecodedByteCount > 0) return true;
      if (v.audioTracks && v.audioTracks.length > 0) return true;
      return true; // Default optimistic on video click-to-unmute in Chromium
    }

    toggleMute() {
      if (!this.video) return { muted: true, hasAudio: false };
      this.video.muted = !this.video.muted;
      if (this.video.paused) {
        const p = this.video.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
      return { muted: this.video.muted, hasAudio: this.hasAudioTrack() };
    }

    setPaused(paused) {
      this.paused = Boolean(paused);
      if (this.video) {
        if (this.paused) this.video.pause();
        else {
          const p = this.video.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      }
    }

    getMetadata() {
      return {
        kind: this.mediaKind,
        width: this.mediaW,
        height: this.mediaH,
        duration: this.duration,
        hasAudio: this.video ? this.hasAudioTrack() : false,
      };
    }

    getExportSource() {
      return {
        kind: this.mediaKind,
        width: this.mediaW,
        height: this.mediaH,
        duration: this.duration,
        frames: this.frames,
        staticImage: this.staticImage,
        customTexts: this.customTexts.slice(),
      };
    }

    destroy() {
      this.destroyed = true;
      this.stopMedia();
      if (this.resizeObserver) {
        try { this.resizeObserver.disconnect(); } catch (_) {}
        this.resizeObserver = null;
      }
      window.removeEventListener('resize', this.onResize);
    }
  }

  root.BitloopRenderer = BinaryRenderer;
})(window);
