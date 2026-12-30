/* Romantic Mini App Flow:
   Screen 1 ("Продолжить") -> Screen 2 (Nickname check) -> Screen 3 (Glyph Rose) -> Screen 4 (Purple message) */
(() => {
  const ACCEPTED_NICKNAMES = new Set(['кудряшка', 'кудряшкенс']);

  const screens = {
    start: document.getElementById('screen-start'),
    question: document.getElementById('screen-question'),
    rose: document.getElementById('screen-rose'),
    final: document.getElementById('screen-final'),
  };

  const els = {
    btnStart: document.getElementById('btn-start'),
    questionForm: document.getElementById('question-form'),
    nicknameInput: document.getElementById('nickname-input'),
    btnSubmit: document.getElementById('btn-submit'),
    questionError: document.getElementById('question-error'),
    roseCanvas: document.getElementById('rose-canvas'),
  };

  let roseAnim = null;
  let transitionLock = false;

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

  function haptic(kind) {
    try {
      const hf = window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.HapticFeedback;
      if (!hf) return;
      if (kind === 'success') hf.notificationOccurred('success');
      else if (kind === 'error') hf.notificationOccurred('error');
      else hf.impactOccurred('light');
    } catch (_) {}
  }

  function normalizeNickname(raw) {
    return String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/ё/g, 'е');
  }

  function switchScreen(fromEl, toEl, afterShow) {
    if (transitionLock) return;
    transitionLock = true;

    fromEl.classList.remove('is-active');
    fromEl.classList.add('is-leaving');

    window.setTimeout(() => {
      fromEl.hidden = true;
      fromEl.classList.remove('is-leaving');

      toEl.hidden = false;
      // Trigger reflow so opacity transition plays reliably
      void toEl.offsetWidth;
      toEl.classList.add('is-active');

      transitionLock = false;
      if (typeof afterShow === 'function') afterShow();
    }, 460);
  }

  function showRoseStage() {
    switchScreen(screens.question, screens.rose, () => {
      if (roseAnim) {
        roseAnim.destroy();
        roseAnim = null;
      }
      roseAnim = new window.RoseGlyphAnimation(els.roseCanvas, {
        onComplete() {
          if (roseAnim) {
            roseAnim.destroy();
            roseAnim = null;
          }
          showFinalStage();
        },
      });
      roseAnim.start();
    });
  }

  function showFinalStage() {
    // Immediate calm fade into pure black purple message
    screens.rose.classList.remove('is-active');
    window.setTimeout(() => {
      screens.rose.hidden = true;
      screens.final.hidden = false;
      void screens.final.offsetWidth;
      screens.final.classList.add('is-active');
      window.setTimeout(() => {
        screens.final.classList.add('is-revealed');
      }, 80);
    }, 220);
  }

  function triggerError(msg) {
    haptic('error');
    els.questionError.textContent = msg;
    els.nicknameInput.classList.remove('is-error');
    void els.nicknameInput.offsetWidth;
    els.nicknameInput.classList.add('is-error');
    els.nicknameInput.focus();
  }

  els.btnStart.addEventListener('click', () => {
    haptic('tap');
    switchScreen(screens.start, screens.question, () => {
      window.setTimeout(() => els.nicknameInput.focus(), 120);
    });
  });

  els.nicknameInput.addEventListener('input', () => {
    if (els.questionError.textContent) {
      els.questionError.textContent = '';
    }
    els.nicknameInput.classList.remove('is-error');
  });

  els.questionForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (transitionLock) return;

    const value = normalizeNickname(els.nicknameInput.value);
    if (!value) {
      triggerError('Сначала напишите прозвище');
      return;
    }

    if (!ACCEPTED_NICKNAMES.has(value)) {
      triggerError('Не то, попробуйте ещё раз');
      return;
    }

    haptic('success');
    els.nicknameInput.blur();
    showRoseStage();
  });

  window.addEventListener('beforeunload', () => {
    if (roseAnim) {
      roseAnim.destroy();
      roseAnim = null;
    }
  });

  initTelegramWebApp();
})();
