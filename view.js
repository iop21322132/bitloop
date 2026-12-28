/* Bitloop Minimal Viewer — pure black canvas with looping colored 0/1 rendering and zero chrome
   Supports both Node server mode (/v/:id) and GitHub Pages + Telegram Mini App mode (v/?f=id.ext) */
(() => {
  const canvas = document.getElementById('stage');
  const message = document.getElementById('message');

  const FILE_RE = /^[a-z0-9]{4,24}\.(mp4|m4v|mov|webm|ogv|gif|webp)$/i;
  const START_RE = /^([a-z0-9]{4,24})_(mp4|m4v|mov|webm|ogv|gif|webp)$/i;
  const SAFE_GH_PART = /^[a-zA-Z0-9._-]+$/;

  const EXT_INFO = {
    mp4: { kind: 'video', mimeType: 'video/mp4' },
    m4v: { kind: 'video', mimeType: 'video/mp4' },
    mov: { kind: 'video', mimeType: 'video/quicktime' },
    webm: { kind: 'video', mimeType: 'video/webm' },
    ogv: { kind: 'video', mimeType: 'video/ogg' },
    gif: { kind: 'gif', mimeType: 'image/gif' },
    webp: { kind: 'webp', mimeType: 'image/webp' },
  };

  let renderer = null;
  let paused = false;

  function initTelegramWebApp() {
    try {
      const wa = window.Telegram && window.Telegram.WebApp;
      if (!wa) return;
      wa.ready();
      if (typeof wa.expand === 'function') wa.expand();
      if (typeof wa.setHeaderColor === 'function') wa.setHeaderColor('#000000');
      if (typeof wa.setBackgroundColor === 'function') wa.setBackgroundColor('#000000');
      if (typeof wa.setBottomBarColor === 'function') wa.setBottomBarColor('#000000');
      if (typeof wa.disableVerticalSwipes === 'function') wa.disableVerticalSwipes();
    } catch (_) {}
  }

  function showMessage(text) {
    message.textContent = text;
    message.hidden = false;
  }

  function parseStartParam() {
    const qs = new URLSearchParams(window.location.search);
    let raw = qs.get('tgWebAppStartParam') || qs.get('startapp') || '';

    if (!raw && window.location.hash) {
      try {
        const hs = new URLSearchParams(window.location.hash.replace(/^#/, ''));
        raw = hs.get('tgWebAppStartParam') || '';
        if (!raw) {
          const waData = hs.get('tgWebAppData');
          if (waData) {
            const inner = new URLSearchParams(waData);
            raw = inner.get('start_param') || '';
          }
        }
      } catch (_) {}
    }

    if (!raw) {
      try {
        const wa = window.Telegram && window.Telegram.WebApp;
        raw = (wa && wa.initDataUnsafe && wa.initDataUnsafe.start_param) || '';
      } catch (_) {}
    }

    const match = START_RE.exec(raw);
    if (!match) return '';
    return `${match[1]}.${match[2].toLowerCase()}`;
  }

  function detectGitHubCoords(qs) {
    let owner = qs.get('o') || '';
    let repo = qs.get('r') || '';
    let branch = qs.get('b') || 'main';

    if (!owner || !repo) {
      const host = window.location.hostname || '';
      if (host.endsWith('.github.io')) {
        owner = owner || host.slice(0, -'.github.io'.length);
        const segs = window.location.pathname.split('/').filter(Boolean);
        // On /<repo>/v/..., segs[0] is the repo name; on user site /v/..., owner.github.io is the repo
        if (segs.length && segs[0] !== 'v') {
          repo = repo || segs[0];
        } else if (owner) {
          repo = repo || `${owner}.github.io`;
        }
      }
    }

    // Fallback to saved settings if opened on same browser/origin with custom domain
    if (!owner || !repo) {
      try {
        const saved = JSON.parse(localStorage.getItem('bitloop_gh_config') || '{}');
        if (saved && saved.repo && saved.repo.includes('/')) {
          const [so, sr] = saved.repo.split('/');
          owner = owner || so;
          repo = repo || sr;
          if (!qs.get('b') && saved.branch) branch = saved.branch;
        }
      } catch (_) {}
    }

    if (owner && !SAFE_GH_PART.test(owner)) owner = '';
    if (repo && !SAFE_GH_PART.test(repo)) repo = '';
    if (!SAFE_GH_PART.test(branch)) branch = 'main';
    return { owner, repo, branch };
  }

  async function tryLoadUrls(urls, info) {
    let lastErr = null;
    for (const url of urls) {
      try {
        await renderer.loadFromUrl(url, info);
        return true;
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('Failed to load media');
  }

  async function bootStaticFile(fileName) {
    const ext = fileName.split('.').pop().toLowerCase();
    const info = EXT_INFO[ext];
    if (!info) {
      showMessage('Формат не поддерживается');
      return;
    }

    const qs = new URLSearchParams(window.location.search);
    const { owner, repo, branch } = detectGitHubCoords(qs);

    const urls = [];
    if (owner && repo) {
      // raw.githubusercontent.com serves new uploads immediately with CORS enabled (no Pages rebuild wait)
      urls.push(
        `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/media/${encodeURIComponent(fileName)}`
      );
    }
    // Same-origin GitHub Pages / local static fallback
    urls.push(`../media/${encodeURIComponent(fileName)}`);

    renderer = new window.BitloopRenderer(canvas, {
      compact: false,
      fillRatio: 0.96,
    });

    try {
      await tryLoadUrls(urls, info);
    } catch (_) {
      showMessage('Файл не найден или ещё публикуется');
    }
  }

  async function bootServerId(id) {
    let item = null;
    try {
      const res = await fetch(`/api/media/${encodeURIComponent(id)}?hit=1`, { cache: 'no-store' });
      if (!res.ok) {
        showMessage('Ссылка не найдена');
        return;
      }
      const data = await res.json();
      item = data && data.item ? data.item : null;
      if (!item || !item.fileUrl) {
        showMessage('Ссылка не найдена');
        return;
      }
    } catch (_) {
      showMessage('Не удалось загрузить файл');
      return;
    }

    renderer = new window.BitloopRenderer(canvas, {
      compact: false,
      fillRatio: 0.96,
    });

    try {
      await renderer.loadFromUrl(item.fileUrl, {
        kind: item.kind,
        mimeType: item.mimeType,
      });
    } catch (_) {
      showMessage('Не удалось воспроизвести файл');
    }
  }

  async function boot() {
    initTelegramWebApp();

    const qs = new URLSearchParams(window.location.search);
    const fParam = qs.get('f') || parseStartParam();
    if (fParam && FILE_RE.test(fParam)) {
      await bootStaticFile(fParam);
      return;
    }

    const match = window.location.pathname.match(/\/v\/([a-z0-9]{4,24})\/?$/);
    if (match) {
      await bootServerId(match[1]);
      return;
    }

    showMessage('Ссылка не найдена');
  }

  // Silent gesture controls without cluttering the screen
  canvas.addEventListener('click', () => {
    if (!renderer) return;
    renderer.toggleMute();
  });

  window.addEventListener('keydown', (e) => {
    if (!renderer) return;
    if (e.code === 'KeyM') {
      renderer.toggleMute();
    } else if (e.code === 'Space') {
      e.preventDefault();
      paused = !paused;
      renderer.setPaused(paused);
    } else if (e.code === 'KeyF') {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {});
      } else if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    }
  });

  window.addEventListener('beforeunload', () => {
    if (renderer) renderer.destroy();
  });

  boot();
})();
