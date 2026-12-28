/* Bitloop Main Upload Page Controller
   Auto-detects Node server mode (/api/config) vs static GitHub Pages + Telegram Mini App mode */
(() => {
  const THEME_KEY = 'bitloop_theme';
  const RECENT_KEY = 'bitloop_recent_links';
  const GH_CONFIG_KEY = 'bitloop_gh_config';
  const ALLOWED_EXTS = ['.mp4', '.m4v', '.mov', '.webm', '.ogv', '.gif', '.webp'];
  const ID_ALPHABET = 'abcdefghijkmnopqrstuvwxyz23456789';
  const GH_MAX_MB = 25;

  const els = {
    btnTheme: document.getElementById('btn-theme'),
    btnGhSettings: document.getElementById('btn-gh-settings'),
    btnOpenUpload: document.getElementById('btn-open-upload'),
    heroMeta: document.getElementById('hero-meta'),

    recentSection: document.getElementById('recent-section'),
    recentCount: document.getElementById('recent-count'),
    recentList: document.getElementById('recent-list'),

    dropOverlay: document.getElementById('drop-overlay'),

    modal: document.getElementById('upload-modal'),
    modalTitle: document.getElementById('modal-title'),
    btnCloseModal: document.getElementById('btn-close-modal'),

    stepPick: document.getElementById('step-pick'),
    uploadDropzone: document.getElementById('upload-dropzone'),
    dropzoneSub: document.getElementById('dropzone-sub'),
    fileInput: document.getElementById('file-input'),
    pickError: document.getElementById('pick-error'),

    stepMedia: document.getElementById('step-media'),
    previewCanvas: document.getElementById('preview-canvas'),
    previewStatus: document.getElementById('preview-status'),
    fileName: document.getElementById('file-name'),
    fileSpecs: document.getElementById('file-specs'),
    btnReselect: document.getElementById('btn-reselect'),

    tokenField: document.getElementById('token-field'),
    uploadTokenInput: document.getElementById('upload-token-input'),
    ghSetupNotice: document.getElementById('gh-setup-notice'),
    btnOpenGhFromUpload: document.getElementById('btn-open-gh-from-upload'),

    progressWrap: document.getElementById('progress-wrap'),
    progressFill: document.getElementById('progress-fill'),
    progressLabel: document.getElementById('progress-label'),

    resultWrap: document.getElementById('result-wrap'),
    resultUrl: document.getElementById('result-url'),
    btnCopyLink: document.getElementById('btn-copy-link'),
    copyLabel: document.getElementById('copy-label'),
    copyIcon: document.getElementById('copy-icon'),

    tgResultWrap: document.getElementById('tg-result-wrap'),
    resultTgUrl: document.getElementById('result-tg-url'),
    btnCopyTgLink: document.getElementById('btn-copy-tg-link'),
    copyTgLabel: document.getElementById('copy-tg-label'),
    copyTgIcon: document.getElementById('copy-tg-icon'),

    uploadError: document.getElementById('upload-error'),
    actionsPreview: document.getElementById('actions-preview'),
    btnCancelUpload: document.getElementById('btn-cancel-upload'),
    btnCreateLink: document.getElementById('btn-create-link'),

    actionsResult: document.getElementById('actions-result'),
    btnAddAnother: document.getElementById('btn-add-another'),
    btnOpenResult: document.getElementById('btn-open-result'),

    ghModal: document.getElementById('gh-modal'),
    btnCloseGhModal: document.getElementById('btn-close-gh-modal'),
    ghForm: document.getElementById('gh-form'),
    ghRepoInput: document.getElementById('gh-repo-input'),
    ghBranchInput: document.getElementById('gh-branch-input'),
    ghTokenInput: document.getElementById('gh-token-input'),
    ghTgInput: document.getElementById('gh-tg-input'),
    ghError: document.getElementById('gh-error'),
    btnGhClear: document.getElementById('btn-gh-clear'),
  };

  const state = {
    mode: 'detecting', // 'server' | 'github'
    maxUploadMb: 120,
    maxUploadBytes: 120 * 1024 * 1024,
    requiresUploadToken: false,
    ghConfig: null,
    selectedFile: null,
    mediaMeta: null,
    renderer: null,
    isUploading: false,
    activeXhr: null,
    copyTimer: 0,
    copyTgTimer: 0,
    dragDepth: 0,
  };

  function initTelegramWebApp() {
    try {
      const wa = window.Telegram && window.Telegram.WebApp;
      if (!wa) return;
      wa.ready();
      if (typeof wa.expand === 'function') wa.expand();
      const start = (wa.initDataUnsafe && wa.initDataUnsafe.start_param) || '';
      if (/^[a-z0-9]{4,24}_(mp4|m4v|mov|webm|ogv|gif|webp)$/i.test(start)) {
        const idx = start.lastIndexOf('_');
        const f = `${start.slice(0, idx)}.${start.slice(idx + 1).toLowerCase()}`;
        document.documentElement.style.background = '#000000';
        const p = window.location.pathname.replace(/\/index\.html$/i, '/');
        const basePath = p.endsWith('/') ? p : `${p}/`;
        window.location.replace(`${basePath}v/?f=${encodeURIComponent(f)}`);
      }
    } catch (_) {}
  }

  function detectDefaultRepo() {
    const host = window.location.hostname || '';
    if (!host.endsWith('.github.io')) return '';
    const owner = host.slice(0, -'.github.io'.length);
    const segs = window.location.pathname.split('/').filter(Boolean);
    const repo = segs.length ? segs[0] : `${owner}.github.io`;
    return owner && repo ? `${owner}/${repo}` : '';
  }

  function loadGhConfig() {
    try {
      const raw = localStorage.getItem(GH_CONFIG_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return {
        repo: String(parsed.repo || detectDefaultRepo() || '').trim(),
        branch: String(parsed.branch || 'main').trim() || 'main',
        token: String(parsed.token || '').trim(),
        tgApp: String(parsed.tgApp || '').trim(),
      };
    } catch (_) {
      return {
        repo: detectDefaultRepo(),
        branch: 'main',
        token: '',
        tgApp: '',
      };
    }
  }

  function saveGhConfig(cfg) {
    state.ghConfig = cfg;
    try {
      localStorage.setItem(GH_CONFIG_KEY, JSON.stringify(cfg));
    } catch (_) {}
  }

  function normalizeTgApp(val) {
    const raw = String(val || '').trim();
    if (!raw) return '';
    const clean = raw
      .replace(/^https?:\/\//i, '')
      .replace(/^t\.me\//i, '')
      .replace(/^@/, '')
      .replace(/\/+$/, '');
    const parts = clean.split('/').filter(Boolean);
    if (!parts.length) return '';
    if (parts.length === 1) return `https://t.me/${parts[0]}`;
    return `https://t.me/${parts[0]}/${parts[1]}`;
  }

  function formatBytes(bytes) {
    const b = Number(bytes || 0);
    if (b < 1024) return `${b} Б`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} КБ`;
    return `${(b / (1024 * 1024)).toFixed(1)} МБ`;
  }

  function formatDuration(sec) {
    const s = Number(sec || 0);
    if (!Number.isFinite(s) || s <= 0) return '';
    if (s < 60) return `${s.toFixed(1)} с`;
    const m = Math.floor(s / 60);
    const rem = Math.round(s % 60);
    return `${m}:${String(rem).padStart(2, '0')}`;
  }

  function getFileExt(name, mime) {
    const lower = String(name || '').toLowerCase();
    for (const ext of ALLOWED_EXTS) {
      if (lower.endsWith(ext)) return ext.slice(1);
    }
    const m = String(mime || '').toLowerCase();
    if (m === 'image/gif') return 'gif';
    if (m === 'image/webp') return 'webp';
    if (m === 'video/webm') return 'webm';
    if (m === 'video/quicktime') return 'mov';
    if (m === 'video/ogg') return 'ogv';
    if (m === 'video/mp4') return 'mp4';
    return '';
  }

  function hasAllowedExt(name) {
    const lower = String(name || '').toLowerCase();
    return ALLOWED_EXTS.some((ext) => lower.endsWith(ext));
  }

  function generateId(len = 8) {
    const buf = new Uint8Array(len);
    crypto.getRandomValues(buf);
    let out = '';
    for (let i = 0; i < len; i++) {
      out += ID_ALPHABET[buf[i] % ID_ALPHABET.length];
    }
    return out;
  }

  function encodeBase64Path(p) {
    return p.split('/').map((s) => encodeURIComponent(s)).join('/');
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const idx = res.indexOf(',');
        if (idx === -1) return reject(new Error('Не удалось прочитать файл'));
        resolve(res.slice(idx + 1));
      };
      reader.onerror = () => reject(new Error('Ошибка чтения файла'));
      reader.readAsDataURL(file);
    });
  }

  function loadRecent() {
    try {
      const raw = localStorage.getItem(RECENT_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function saveRecent(list) {
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 20)));
    } catch (_) {}
  }

  function makeIcon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.5');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    if (name === 'copy') {
      svg.innerHTML =
        '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>';
    } else if (name === 'check') {
      svg.innerHTML = '<polyline points="20 6 9 17 4 12"/>';
    } else if (name === 'open') {
      svg.innerHTML =
        '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>';
    } else if (name === 'trash') {
      svg.innerHTML =
        '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>';
    }
    return svg;
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (_) {}
    document.body.removeChild(ta);
    return ok;
  }

  async function deleteGitHubFile(item) {
    const cfg = state.ghConfig || loadGhConfig();
    if (!cfg.token || !item.repo || !item.fileName) return;
    const branch = item.branch || cfg.branch || 'main';
    const filePath = `media/${item.fileName}`;
    let sha = item.sha || '';

    if (!sha) {
      const getRes = await fetch(
        `https://api.github.com/repos/${encodeBase64Path(item.repo)}/contents/${encodeBase64Path(filePath)}?ref=${encodeURIComponent(branch)}`,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${cfg.token}`,
          },
        }
      );
      if (getRes.ok) {
        const info = await getRes.json();
        sha = info.sha || '';
      }
    }
    if (!sha) return;

    await fetch(
      `https://api.github.com/repos/${encodeBase64Path(item.repo)}/contents/${encodeBase64Path(filePath)}`,
      {
        method: 'DELETE',
        headers: {
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.token}`,
        },
        body: JSON.stringify({
          message: `Remove ${item.fileName}`,
          sha,
          branch,
        }),
      }
    );
  }

  function renderRecent() {
    const items = loadRecent();
    els.recentList.innerHTML = '';
    if (!items.length) {
      els.recentSection.hidden = true;
      return;
    }

    els.recentSection.hidden = false;
    els.recentCount.textContent = String(items.length);

    for (const item of items) {
      const fullUrl = item.tgUrl || item.url || `${window.location.origin}/v/${item.id}`;
      const row = document.createElement('div');
      row.className = 'recent-row';

      const info = document.createElement('div');
      info.className = 'recent-info';

      const link = document.createElement('a');
      link.className = 'recent-link';
      link.href = item.path || item.url || `/v/${item.id}`;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = item.url || fullUrl;

      const sub = document.createElement('span');
      sub.className = 'recent-sub';
      sub.textContent = [item.originalName || item.id, formatBytes(item.fileSize)].filter(Boolean).join(' · ');

      info.append(link, sub);

      const actions = document.createElement('div');
      actions.className = 'recent-actions';

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn-ghost btn-icon-only';
      copyBtn.title = 'Копировать ссылку';
      copyBtn.setAttribute('aria-label', 'Копировать ссылку');
      copyBtn.appendChild(makeIcon('copy'));
      copyBtn.addEventListener('click', async () => {
        const ok = await copyText(item.url || fullUrl);
        if (!ok) return;
        copyBtn.innerHTML = '';
        copyBtn.appendChild(makeIcon('check'));
        window.setTimeout(() => {
          copyBtn.innerHTML = '';
          copyBtn.appendChild(makeIcon('copy'));
        }, 1600);
      });

      const openLink = document.createElement('a');
      openLink.className = 'btn-ghost btn-icon-only';
      openLink.href = item.path || item.url || `/v/${item.id}`;
      openLink.target = '_blank';
      openLink.rel = 'noopener';
      openLink.title = 'Открыть';
      openLink.setAttribute('aria-label', 'Открыть ссылку');
      openLink.appendChild(makeIcon('open'));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-ghost btn-icon-only btn-danger-ghost';
      delBtn.title = 'Удалить';
      delBtn.setAttribute('aria-label', 'Удалить ссылку');
      delBtn.appendChild(makeIcon('trash'));
      delBtn.addEventListener('click', async () => {
        try {
          if (item.mode === 'github') {
            await deleteGitHubFile(item);
          } else if (item.deleteToken) {
            await fetch(`/api/media/${encodeURIComponent(item.id)}`, {
              method: 'DELETE',
              headers: { 'X-Delete-Token': item.deleteToken },
            });
          }
        } catch (_) {}
        const next = loadRecent().filter((r) => r.id !== item.id);
        saveRecent(next);
        renderRecent();
      });

      actions.append(copyBtn, openLink, delBtn);
      row.append(info, actions);
      els.recentList.appendChild(row);
    }
  }

  function destroyRenderer() {
    if (state.renderer) {
      state.renderer.destroy();
      state.renderer = null;
    }
  }

  function syncGhNotice() {
    const needSetup = state.mode === 'github' && !(state.ghConfig && state.ghConfig.token && state.ghConfig.repo);
    els.ghSetupNotice.hidden = !needSetup;
  }

  function showPickStep() {
    if (state.activeXhr) {
      state.activeXhr.abort();
      state.activeXhr = null;
    }
    state.isUploading = false;
    state.selectedFile = null;
    state.mediaMeta = null;
    destroyRenderer();

    els.modalTitle.textContent = 'Добавить файл';
    els.stepPick.hidden = false;
    els.stepMedia.hidden = true;
    els.pickError.hidden = true;
    els.uploadError.hidden = true;
    els.progressWrap.hidden = true;
    els.progressFill.style.transform = 'scaleX(0)';
    els.progressLabel.textContent = '0%';
    els.resultWrap.hidden = true;
    els.tgResultWrap.hidden = true;
    els.actionsPreview.hidden = false;
    els.actionsResult.hidden = true;
    els.btnReselect.hidden = false;
    els.btnCreateLink.disabled = false;
    els.btnCreateLink.textContent = 'Создать ссылку';
    els.fileInput.value = '';
    els.tokenField.hidden = !(state.mode === 'server' && state.requiresUploadToken);
    els.ghSetupNotice.hidden = true;
  }

  function openModal() {
    els.modal.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeModal() {
    if (state.activeXhr) {
      state.activeXhr.abort();
      state.activeXhr = null;
    }
    destroyRenderer();
    state.isUploading = false;
    state.selectedFile = null;
    els.modal.hidden = true;
    document.body.style.overflow = '';
  }

  function openGhModal() {
    const cfg = state.ghConfig || loadGhConfig();
    els.ghRepoInput.value = cfg.repo || detectDefaultRepo() || '';
    els.ghBranchInput.value = cfg.branch || 'main';
    els.ghTokenInput.value = cfg.token || '';
    els.ghTgInput.value = cfg.tgApp || '';
    els.ghError.hidden = true;
    els.ghModal.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeGhModal() {
    els.ghModal.hidden = true;
    if (els.modal.hidden) document.body.style.overflow = '';
    syncGhNotice();
  }

  function updateFileSpecsText(file, meta) {
    const parts = [];
    if (meta && meta.kind) {
      parts.push(meta.kind === 'video' ? 'Видео' : meta.kind.toUpperCase());
    }
    parts.push(formatBytes(file.size));
    if (meta && meta.width > 0 && meta.height > 0) {
      parts.push(`${meta.width}×${meta.height}`);
    }
    const dur = meta ? formatDuration(meta.duration) : '';
    if (dur) parts.push(dur);
    els.fileSpecs.textContent = parts.join(' · ');
  }

  async function selectFile(file) {
    if (!file) return;
    openModal();
    showPickStep();

    if (!hasAllowedExt(file.name) && !file.type.startsWith('video/') && file.type !== 'image/gif' && file.type !== 'image/webp') {
      els.pickError.textContent = 'Поддерживаются только MP4, WebM, MOV, M4V, OGV, GIF и WebP';
      els.pickError.hidden = false;
      return;
    }

    if (file.size > state.maxUploadBytes) {
      els.pickError.textContent = `Файл превышает лимит ${state.maxUploadMb} МБ`;
      els.pickError.hidden = false;
      return;
    }

    if (file.size === 0) {
      els.pickError.textContent = 'Выбран пустой файл';
      els.pickError.hidden = false;
      return;
    }

    state.selectedFile = file;
    els.stepPick.hidden = true;
    els.stepMedia.hidden = false;
    els.modalTitle.textContent = 'Предпросмотр';
    els.fileName.textContent = file.name || 'media';
    updateFileSpecsText(file, null);

    els.previewStatus.textContent = 'Подготовка предпросмотра';
    els.previewStatus.hidden = false;
    els.uploadError.hidden = true;
    els.tokenField.hidden = !(state.mode === 'server' && state.requiresUploadToken);
    syncGhNotice();

    destroyRenderer();
    state.renderer = new window.BitloopRenderer(els.previewCanvas, {
      compact: true,
      fillRatio: 0.94,
    });

    try {
      const meta = await state.renderer.loadFromFile(file);
      if (state.selectedFile !== file) return;
      state.mediaMeta = meta;
      els.previewStatus.hidden = true;
      updateFileSpecsText(file, meta);
    } catch (_) {
      if (state.selectedFile !== file) return;
      els.previewStatus.textContent = 'Предпросмотр недоступен';
      els.previewStatus.hidden = false;
    }
  }

  function showResultState(webUrl, openHref, tgUrl) {
    els.progressFill.style.transform = 'scaleX(1)';
    els.progressLabel.textContent = '100%';
    els.progressWrap.hidden = true;
    els.tokenField.hidden = true;
    els.ghSetupNotice.hidden = true;
    els.btnReselect.hidden = true;
    els.actionsPreview.hidden = true;
    els.actionsResult.hidden = false;
    els.resultWrap.hidden = false;
    els.resultUrl.value = webUrl;
    els.btnOpenResult.href = openHref;
    els.modalTitle.textContent = 'Ссылка готова';
    els.copyLabel.textContent = 'Копировать';
    setCopyIcon(els.copyIcon, 'copy');

    if (tgUrl) {
      els.tgResultWrap.hidden = false;
      els.resultTgUrl.value = tgUrl;
      els.copyTgLabel.textContent = 'Копировать';
      setCopyIcon(els.copyTgIcon, 'copy');
    } else {
      els.tgResultWrap.hidden = true;
    }
  }

  function resetUploadButton() {
    state.isUploading = false;
    els.progressWrap.hidden = true;
    els.btnReselect.hidden = false;
    els.btnCreateLink.disabled = false;
    els.btnCreateLink.textContent = 'Создать ссылку';
  }

  function uploadToServer(file) {
    const uploadToken = els.uploadTokenInput.value.trim();
    if (state.requiresUploadToken && !uploadToken) {
      els.uploadError.textContent = 'Введите токен загрузки';
      els.uploadError.hidden = false;
      els.uploadTokenInput.focus();
      return;
    }

    state.isUploading = true;
    els.uploadError.hidden = true;
    els.btnCreateLink.disabled = true;
    els.btnCreateLink.textContent = 'Загрузка…';
    els.btnReselect.hidden = true;
    els.progressWrap.hidden = false;
    els.progressFill.style.transform = 'scaleX(0)';
    els.progressLabel.textContent = '0%';

    const xhr = new XMLHttpRequest();
    state.activeXhr = xhr;
    xhr.open('POST', '/api/media', true);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name || 'media'));
    if (state.mediaMeta) {
      if (state.mediaMeta.width) xhr.setRequestHeader('X-Media-Width', String(state.mediaMeta.width));
      if (state.mediaMeta.height) xhr.setRequestHeader('X-Media-Height', String(state.mediaMeta.height));
      if (state.mediaMeta.duration) xhr.setRequestHeader('X-Media-Duration', String(state.mediaMeta.duration));
    }
    if (uploadToken) {
      xhr.setRequestHeader('X-Upload-Token', uploadToken);
    }

    xhr.upload.addEventListener('progress', (e) => {
      if (!e.lengthComputable) return;
      const ratio = Math.max(0, Math.min(1, e.loaded / e.total));
      els.progressFill.style.transform = `scaleX(${ratio.toFixed(4)})`;
      els.progressLabel.textContent = `${Math.round(ratio * 100)}%`;
    });

    xhr.addEventListener('load', () => {
      state.activeXhr = null;
      let data = {};
      try {
        data = JSON.parse(xhr.responseText || '{}');
      } catch (_) {}

      if (xhr.status < 200 || xhr.status >= 300 || !data.ok) {
        resetUploadButton();
        els.uploadError.textContent = data.error || 'Не удалось загрузить файл';
        els.uploadError.hidden = false;
        return;
      }

      state.isUploading = false;
      const fullUrl = data.url || `${window.location.origin}${data.path}`;
      const record = {
        mode: 'server',
        id: data.id,
        path: data.path,
        url: fullUrl,
        originalName: file.name || data.id,
        fileSize: file.size,
        deleteToken: data.deleteToken || '',
        createdAt: new Date().toISOString(),
      };
      const recent = loadRecent().filter((r) => r.id !== record.id);
      recent.unshift(record);
      saveRecent(recent);
      renderRecent();

      showResultState(fullUrl, data.path, '');
    });

    xhr.addEventListener('error', () => {
      state.activeXhr = null;
      resetUploadButton();
      els.uploadError.textContent = 'Ошибка соединения с сервером';
      els.uploadError.hidden = false;
    });

    xhr.addEventListener('abort', () => {
      state.activeXhr = null;
      state.isUploading = false;
    });

    xhr.send(file);
  }

  async function uploadToGitHub(file) {
    const cfg = state.ghConfig || loadGhConfig();
    if (!cfg.token || !cfg.repo || !cfg.repo.includes('/')) {
      syncGhNotice();
      openGhModal();
      return;
    }

    const ext = getFileExt(file.name, file.type);
    if (!ext) {
      els.uploadError.textContent = 'Не удалось определить формат файла';
      els.uploadError.hidden = false;
      return;
    }

    state.isUploading = true;
    els.uploadError.hidden = true;
    els.ghSetupNotice.hidden = true;
    els.btnCreateLink.disabled = true;
    els.btnCreateLink.textContent = 'Подготовка…';
    els.btnReselect.hidden = true;
    els.progressWrap.hidden = false;
    els.progressFill.style.transform = 'scaleX(0.05)';
    els.progressLabel.textContent = '…';

    let base64;
    try {
      base64 = await fileToBase64(file);
    } catch (err) {
      resetUploadButton();
      els.uploadError.textContent = err.message || 'Ошибка чтения файла';
      els.uploadError.hidden = false;
      return;
    }

    if (!state.selectedFile || state.selectedFile !== file) {
      state.isUploading = false;
      return;
    }

    const id = generateId(8);
    const fileName = `${id}.${ext}`;
    const branch = cfg.branch || 'main';
    const [owner, repo] = cfg.repo.split('/');
    const apiUrl = `https://api.github.com/repos/${encodeBase64Path(cfg.repo)}/contents/media/${encodeURIComponent(fileName)}`;

    els.btnCreateLink.textContent = 'Загрузка…';
    const payload = JSON.stringify({
      message: `Add ${fileName}`,
      content: base64,
      branch,
    });

    const xhr = new XMLHttpRequest();
    state.activeXhr = xhr;
    xhr.open('PUT', apiUrl, true);
    xhr.setRequestHeader('Accept', 'application/vnd.github+json');
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.setRequestHeader('Authorization', `Bearer ${cfg.token}`);

    xhr.upload.addEventListener('progress', (e) => {
      if (!e.lengthComputable) return;
      const ratio = Math.max(0.05, Math.min(0.99, e.loaded / e.total));
      els.progressFill.style.transform = `scaleX(${ratio.toFixed(4)})`;
      els.progressLabel.textContent = `${Math.round(ratio * 100)}%`;
    });

    xhr.addEventListener('load', () => {
      state.activeXhr = null;
      let data = {};
      try {
        data = JSON.parse(xhr.responseText || '{}');
      } catch (_) {}

      if (xhr.status < 200 || xhr.status >= 300) {
        resetUploadButton();
        syncGhNotice();
        if (xhr.status === 401 || xhr.status === 403) {
          els.uploadError.textContent = 'Нет прав на запись в репозиторий. Проверьте GitHub Token';
        } else if (xhr.status === 404) {
          els.uploadError.textContent = 'Репозиторий или ветка не найдены';
        } else {
          els.uploadError.textContent = data.message || 'Ошибка загрузки в GitHub';
        }
        els.uploadError.hidden = false;
        return;
      }

      state.isUploading = false;
      const locPath = window.location.pathname.replace(/\/index\.html$/i, '/');
      const basePath = locPath.endsWith('/') ? locPath : `${locPath}/`;
      const baseDir = `${window.location.origin}${basePath}`;
      const params = new URLSearchParams({ f: fileName });
      const host = window.location.hostname || '';
      if (!host.endsWith('.github.io')) {
        params.set('o', owner);
        params.set('r', repo);
        if (branch !== 'main') params.set('b', branch);
      } else if (branch !== 'main') {
        params.set('b', branch);
      }

      const relPath = `v/?${params.toString()}`;
      const webUrl = `${baseDir}${relPath}`;
      const tgBase = normalizeTgApp(cfg.tgApp);
      const tgUrl = tgBase ? `${tgBase}?startapp=${id}_${ext}` : '';

      const record = {
        mode: 'github',
        id,
        fileName,
        repo: cfg.repo,
        branch,
        sha: (data.content && data.content.sha) || '',
        path: relPath,
        url: webUrl,
        tgUrl,
        originalName: file.name || fileName,
        fileSize: file.size,
        createdAt: new Date().toISOString(),
      };
      const recent = loadRecent().filter((r) => r.id !== record.id);
      recent.unshift(record);
      saveRecent(recent);
      renderRecent();

      showResultState(webUrl, relPath, tgUrl);
    });

    xhr.addEventListener('error', () => {
      state.activeXhr = null;
      resetUploadButton();
      els.uploadError.textContent = 'Ошибка соединения с GitHub API';
      els.uploadError.hidden = false;
    });

    xhr.addEventListener('abort', () => {
      state.activeXhr = null;
      state.isUploading = false;
    });

    xhr.send(payload);
  }

  function uploadSelectedFile() {
    const file = state.selectedFile;
    if (!file || state.isUploading) return;
    if (state.mode === 'github') uploadToGitHub(file);
    else uploadToServer(file);
  }

  function setCopyIcon(svgEl, name) {
    svgEl.innerHTML =
      name === 'check'
        ? '<polyline points="20 6 9 17 4 12"/>'
        : '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>';
  }

  function applyGitHubMode() {
    state.mode = 'github';
    state.ghConfig = loadGhConfig();
    state.maxUploadMb = GH_MAX_MB;
    state.maxUploadBytes = GH_MAX_MB * 1024 * 1024;
    els.btnGhSettings.hidden = false;
    els.heroMeta.textContent = `MP4 · WebM · MOV · GIF · WebP · до ${GH_MAX_MB} МБ`;
    els.dropzoneSub.textContent = `До ${GH_MAX_MB} МБ · MP4, WebM, MOV, GIF, WebP`;
    els.tokenField.hidden = true;
  }

  async function detectRuntimeMode() {
    const host = window.location.hostname || '';
    if (host.endsWith('.github.io') || window.location.protocol === 'file:') {
      applyGitHubMode();
      return;
    }

    try {
      const res = await fetch('/api/config', { cache: 'no-store' });
      const ct = res.headers.get('content-type') || '';
      if (!res.ok || !ct.includes('application/json')) {
        applyGitHubMode();
        return;
      }
      const cfg = await res.json();
      state.mode = 'server';
      if (cfg.maxUploadMb) {
        state.maxUploadMb = cfg.maxUploadMb;
        state.maxUploadBytes = cfg.maxUploadBytes || cfg.maxUploadMb * 1024 * 1024;
        els.heroMeta.textContent = `MP4 · WebM · MOV · GIF · WebP · до ${cfg.maxUploadMb} МБ`;
        els.dropzoneSub.textContent = `До ${cfg.maxUploadMb} МБ · MP4, WebM, MOV, GIF, WebP`;
      }
      state.requiresUploadToken = Boolean(cfg.requiresUploadToken);
      els.tokenField.hidden = !state.requiresUploadToken;
      els.btnGhSettings.hidden = true;
    } catch (_) {
      applyGitHubMode();
    }
  }

  // Theme toggle
  els.btnTheme.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch (_) {}
  });

  // GitHub settings modal events
  els.btnGhSettings.addEventListener('click', openGhModal);
  els.btnOpenGhFromUpload.addEventListener('click', openGhModal);
  els.btnCloseGhModal.addEventListener('click', closeGhModal);
  els.ghModal.addEventListener('click', (e) => {
    if (e.target === els.ghModal) closeGhModal();
  });

  els.btnGhClear.addEventListener('click', () => {
    try { localStorage.removeItem(GH_CONFIG_KEY); } catch (_) {}
    state.ghConfig = loadGhConfig();
    els.ghRepoInput.value = detectDefaultRepo() || '';
    els.ghBranchInput.value = 'main';
    els.ghTokenInput.value = '';
    els.ghTgInput.value = '';
    els.ghError.hidden = true;
  });

  els.ghForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const repo = els.ghRepoInput.value.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '');
    const branch = els.ghBranchInput.value.trim() || 'main';
    const token = els.ghTokenInput.value.trim();
    const tgApp = els.ghTgInput.value.trim();

    if (!/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(repo)) {
      els.ghError.textContent = 'Укажите репозиторий в формате owner/repo';
      els.ghError.hidden = false;
      return;
    }
    if (!token) {
      els.ghError.textContent = 'Введите GitHub Token';
      els.ghError.hidden = false;
      return;
    }

    saveGhConfig({ repo, branch, token, tgApp });
    closeGhModal();
  });

  // Main button & upload modal events
  els.btnOpenUpload.addEventListener('click', () => {
    showPickStep();
    openModal();
  });

  els.btnCloseModal.addEventListener('click', closeModal);
  els.btnCancelUpload.addEventListener('click', closeModal);

  els.modal.addEventListener('click', (e) => {
    if (e.target === els.modal && !state.isUploading) closeModal();
  });

  els.uploadDropzone.addEventListener('click', () => els.fileInput.click());
  els.uploadDropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.fileInput.click();
    }
  });

  els.uploadDropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.uploadDropzone.classList.add('is-dragover');
  });
  els.uploadDropzone.addEventListener('dragleave', () => {
    els.uploadDropzone.classList.remove('is-dragover');
  });
  els.uploadDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    els.uploadDropzone.classList.remove('is-dragover');
    els.dropOverlay.hidden = true;
    state.dragDepth = 0;
    const file = e.dataTransfer && e.dataTransfer.files ? e.dataTransfer.files[0] : null;
    if (file) selectFile(file);
  });

  els.fileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) selectFile(file);
  });

  els.btnReselect.addEventListener('click', () => {
    showPickStep();
    els.fileInput.click();
  });

  els.btnAddAnother.addEventListener('click', () => {
    showPickStep();
  });

  els.btnCreateLink.addEventListener('click', uploadSelectedFile);

  els.btnCopyLink.addEventListener('click', async () => {
    const val = els.resultUrl.value;
    if (!val) return;
    const ok = await copyText(val);
    if (!ok) return;
    els.copyLabel.textContent = 'Скопировано';
    setCopyIcon(els.copyIcon, 'check');
    window.clearTimeout(state.copyTimer);
    state.copyTimer = window.setTimeout(() => {
      els.copyLabel.textContent = 'Копировать';
      setCopyIcon(els.copyIcon, 'copy');
    }, 2000);
  });

  els.btnCopyTgLink.addEventListener('click', async () => {
    const val = els.resultTgUrl.value;
    if (!val) return;
    const ok = await copyText(val);
    if (!ok) return;
    els.copyTgLabel.textContent = 'Скопировано';
    setCopyIcon(els.copyTgIcon, 'check');
    window.clearTimeout(state.copyTgTimer);
    state.copyTgTimer = window.setTimeout(() => {
      els.copyTgLabel.textContent = 'Копировать';
      setCopyIcon(els.copyTgIcon, 'copy');
    }, 2000);
  });

  els.resultUrl.addEventListener('click', () => els.resultUrl.select());
  els.resultTgUrl.addEventListener('click', () => els.resultTgUrl.select());

  // Global drag & drop onto window
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
    state.dragDepth++;
    if (els.modal.hidden && els.ghModal.hidden) els.dropOverlay.hidden = false;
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
    if (file && !state.isUploading) selectFile(file);
  });

  // Clipboard paste support (Ctrl+V a video or GIF)
  window.addEventListener('paste', (e) => {
    const items = e.clipboardData && e.clipboardData.files ? Array.from(e.clipboardData.files) : [];
    const file = items.find((f) => hasAllowedExt(f.name) || f.type.startsWith('video/') || f.type === 'image/gif' || f.type === 'image/webp');
    if (file && !state.isUploading) {
      selectFile(file);
    }
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!els.ghModal.hidden) {
      closeGhModal();
    } else if (!els.modal.hidden && !state.isUploading) {
      closeModal();
    }
  });

  initTelegramWebApp();
  detectRuntimeMode();
  renderRecent();
})();
