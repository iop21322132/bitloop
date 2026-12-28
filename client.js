/* Bitloop — client-side video & GIF binary renderer with instant MP4 download */
(() => {
  const THEME_KEY = 'bitloop_theme';
  const ALLOWED_EXTS = ['.mp4', '.m4v', '.mov', '.webm', '.ogv', '.gif', '.webp'];

  const els = {
    btnHome: document.getElementById('btn-home'),
    btnAnother: document.getElementById('btn-another'),
    btnTheme: document.getElementById('btn-theme'),
    fileInput: document.getElementById('file-input'),

    heroView: document.getElementById('hero-view'),
    btnAdd: document.getElementById('btn-add'),
    heroError: document.getElementById('hero-error'),

    resultView: document.getElementById('result-view'),
    resultColumn: document.getElementById('result-column'),
    resultFrame: document.getElementById('result-frame'),
    resultCanvas: document.getElementById('result-canvas'),
    resultStatus: document.getElementById('result-status'),
    glyphInputs: document.getElementById('glyph-inputs'),
    textInput1: document.getElementById('text-input-1'),
    textInput2: document.getElementById('text-input-2'),

    btnDownload: document.getElementById('btn-download'),
    downloadProgress: document.getElementById('download-progress'),
    downloadIcon: document.getElementById('download-icon'),
    downloadLabel: document.getElementById('download-label'),
    resultError: document.getElementById('result-error'),

    dropOverlay: document.getElementById('drop-overlay'),
  };

  const state = {
    file: null,
    meta: null,
    renderer: null,
    exportTask: null,
    isExporting: false,
    previewPaused: false,
    resetLabelTimer: 0,
    textTimer: 0,
    dragDepth: 0,
  };

  function getCustomTexts() {
    const a = els.textInput1.value.trim();
    const b = els.textInput2.value.trim();
    return [a, b].filter(Boolean);
  }

  function applyCustomTexts() {
    if (!state.renderer) return;
    state.renderer.setCustomTexts(getCustomTexts());
  }

  function scheduleCustomTexts() {
    window.clearTimeout(state.textTimer);
    state.textTimer = window.setTimeout(applyCustomTexts, 80);
  }

  function initTelegramWebApp() {
    try {
      const wa = window.Telegram && window.Telegram.WebApp;
      if (!wa) return;
      wa.ready();
      if (typeof wa.expand === 'function') wa.expand();
    } catch (_) {}
  }

  function isSupportedFile(file) {
    if (!file) return false;
    const lower = String(file.name || '').toLowerCase();
    if (ALLOWED_EXTS.some((ext) => lower.endsWith(ext))) return true;
    const type = String(file.type || '').toLowerCase();
    return type.startsWith('video/') || type === 'image/gif' || type === 'image/webp';
  }

  function setDownloadIcon(kind) {
    if (kind === 'check') {
      els.downloadIcon.innerHTML = '<polyline points="20 6 9 17 4 12"/>';
    } else {
      els.downloadIcon.innerHTML =
        '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>' +
        '<polyline points="7 10 12 15 17 10"/>' +
        '<line x1="12" y1="15" x2="12" y2="3"/>';
    }
  }

  function fitResultBox(meta) {
    const padX = window.innerWidth <= 600 ? 32 : 48;
    const topSpace = 60 + 20;
    const inputsHeight = 40 + 12;
    const btnHeight = (window.innerWidth <= 600 ? 48 : 52) + 12;
    const bottomSpace = 24 + inputsHeight + btnHeight + 16;
    const maxW = Math.max(220, Math.min(window.innerWidth - padX, 880));
    const maxH = Math.max(180, window.innerHeight - topSpace - bottomSpace);

    const aspect = meta && meta.width > 0 && meta.height > 0 ? meta.width / meta.height : 1;
    let boxW = maxW;
    let boxH = boxW / aspect;
    if (boxH > maxH) {
      boxH = maxH;
      boxW = boxH * aspect;
    }

    // Keep box cleanly usable for very tall videos while staying strictly aligned with inputs & button
    boxW = Math.max(260, Math.round(Math.min(maxW, boxW)));
    boxH = Math.max(160, Math.round(Math.min(maxH, boxH)));

    els.resultColumn.style.width = `${boxW}px`;
    els.resultFrame.style.height = `${boxH}px`;
    els.glyphInputs.classList.toggle('is-narrow', boxW < 420);
  }

  function cancelExport() {
    window.clearTimeout(state.resetLabelTimer);
    if (state.exportTask) {
      state.exportTask.cancel();
      state.exportTask = null;
    }
    state.isExporting = false;
    els.btnDownload.disabled = false;
    els.downloadProgress.style.transform = 'scaleX(0)';
    els.downloadLabel.textContent = 'Скачать';
    setDownloadIcon('download');
  }

  function destroyRenderer() {
    if (state.renderer) {
      state.renderer.destroy();
      state.renderer = null;
    }
  }

  function showHero() {
    cancelExport();
    destroyRenderer();
    state.file = null;
    state.meta = null;
    state.previewPaused = false;
    els.fileInput.value = '';
    els.heroError.hidden = true;
    els.resultError.hidden = true;
    els.resultView.hidden = true;
    els.btnAnother.hidden = true;
    els.heroView.hidden = false;
  }

  async function handleFile(file) {
    if (!file) return;
    if (!isSupportedFile(file)) {
      const targetErr = els.resultView.hidden ? els.heroError : els.resultError;
      targetErr.textContent = 'Поддерживаются MP4, WebM, MOV, GIF и WebP';
      targetErr.hidden = false;
      return;
    }

    cancelExport();
    destroyRenderer();
    state.file = file;
    state.meta = null;
    state.previewPaused = false;

    els.heroError.hidden = true;
    els.resultError.hidden = true;
    els.heroView.hidden = true;
    els.resultView.hidden = false;
    els.btnAnother.hidden = false;
    els.btnDownload.disabled = true;
    els.resultStatus.textContent = 'Подготовка';
    els.resultStatus.hidden = false;

    fitResultBox({ width: 1, height: 1 });

    state.renderer = new window.BitloopRenderer(els.resultCanvas, {
      compact: false,
      fillRatio: 0.96,
      customTexts: getCustomTexts(),
    });

    try {
      const meta = await state.renderer.loadFromFile(file);
      if (state.file !== file) return;
      state.meta = meta;
      fitResultBox(meta);
      els.resultStatus.hidden = true;
      els.btnDownload.disabled = false;
    } catch (_) {
      if (state.file !== file) return;
      els.resultStatus.textContent = 'Не удалось открыть файл';
      els.resultStatus.hidden = false;
      els.btnDownload.disabled = true;
    }
  }

  async function handleDownload() {
    if (!state.file || !state.renderer || state.isExporting) return;
    window.clearTimeout(state.textTimer);
    applyCustomTexts();

    window.clearTimeout(state.resetLabelTimer);
    els.resultError.hidden = true;
    state.isExporting = true;
    els.btnDownload.disabled = true;
    els.downloadProgress.style.transform = 'scaleX(0)';
    els.downloadLabel.textContent = 'Подготовка MP4…';
    setDownloadIcon('download');

    const task = window.BitloopExporter.startExport(state.file, state.renderer, {
      onProgress(ratio) {
        if (!state.isExporting) return;
        const pct = Math.round(Math.max(0, Math.min(1, ratio)) * 100);
        els.downloadProgress.style.transform = `scaleX(${ratio.toFixed(4)})`;
        els.downloadLabel.textContent = `Подготовка MP4 · ${pct}%`;
      },
    });
    state.exportTask = task;

    try {
      const result = await task.promise;
      if (state.exportTask !== task) return;
      state.exportTask = null;
      state.isExporting = false;
      els.downloadProgress.style.transform = 'scaleX(1)';
      setDownloadIcon('check');
      els.downloadLabel.textContent = result.ext === 'mp4' ? 'Готово' : 'Скачано (WebM)';
      els.btnDownload.disabled = false;

      state.resetLabelTimer = window.setTimeout(() => {
        if (state.isExporting) return;
        els.downloadProgress.style.transform = 'scaleX(0)';
        setDownloadIcon('download');
        els.downloadLabel.textContent = 'Скачать';
      }, 2200);
    } catch (err) {
      if (state.exportTask !== task) return;
      state.exportTask = null;
      state.isExporting = false;
      els.downloadProgress.style.transform = 'scaleX(0)';
      setDownloadIcon('download');
      els.downloadLabel.textContent = 'Скачать';
      els.btnDownload.disabled = false;

      if (err && err.message !== 'CANCELLED') {
        els.resultError.textContent = err.message || 'Не удалось сохранить видео';
        els.resultError.hidden = false;
      }
    }
  }

  // Events
  els.btnAdd.addEventListener('click', () => els.fileInput.click());
  els.btnAnother.addEventListener('click', () => els.fileInput.click());
  els.btnHome.addEventListener('click', showHero);
  els.btnDownload.addEventListener('click', handleDownload);

  els.fileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) handleFile(file);
  });

  // Custom text inputs (live update with light debounce)
  els.textInput1.addEventListener('input', scheduleCustomTexts);
  els.textInput2.addEventListener('input', scheduleCustomTexts);

  // Silent click on video toggles sound for videos with audio
  els.resultCanvas.addEventListener('click', () => {
    if (state.renderer) state.renderer.toggleMute();
  });

  // Theme toggle
  els.btnTheme.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch (_) {}
  });

  // Keep button width locked to video on window resize
  window.addEventListener('resize', () => {
    if (!els.resultView.hidden && state.meta) {
      fitResultBox(state.meta);
    }
  });

  // Global drag & drop
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
    state.dragDepth++;
    els.dropOverlay.hidden = false;
  });

  window.addEventListener('dragover', (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
    e.preventDefault();
  });

  window.addEventListener('dragleave', () => {
    if (state.dragDepth > 0) state.dragDepth--;
    if (state.dragDepth === 0) els.dropOverlay.hidden = true;
  });

  window.addEventListener('drop', (e) => {
    e.preventDefault();
    state.dragDepth = 0;
    els.dropOverlay.hidden = true;
    const file = e.dataTransfer && e.dataTransfer.files ? e.dataTransfer.files[0] : null;
    if (file) handleFile(file);
  });

  // Paste from clipboard (Ctrl+V)
  window.addEventListener('paste', (e) => {
    const items = e.clipboardData && e.clipboardData.files ? Array.from(e.clipboardData.files) : [];
    const file = items.find((f) => isSupportedFile(f));
    if (file) handleFile(file);
  });

  // Space pauses preview, M toggles audio (skip when typing inside text inputs)
  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (els.resultView.hidden || !state.renderer) return;
    if (e.code === 'KeyM') {
      state.renderer.toggleMute();
    } else if (e.code === 'Space') {
      e.preventDefault();
      state.previewPaused = !state.previewPaused;
      state.renderer.setPaused(state.previewPaused);
    } else if (e.code === 'Escape' && !state.isExporting) {
      showHero();
    }
  });

  initTelegramWebApp();
})();
