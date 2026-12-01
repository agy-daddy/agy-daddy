(function () {
  var THEME_KEY = 'agy.web.theme';
  var COLOR_KEY = 'agy.web.colorTheme';
  var SPEED_KEY = 'agy.web.drawerSpeed';

  var pref = 'system';
  var colorTheme = 'monochrome';
  var drawerSpeed = 'normal';

  try {
    var savedTheme = window.localStorage.getItem(THEME_KEY);
    if (savedTheme === 'light' || savedTheme === 'dark' || savedTheme === 'system') {
      pref = savedTheme;
    }
    var savedColor = window.localStorage.getItem(COLOR_KEY);
    if (
      savedColor === 'monochrome' ||
      savedColor === 'purple' ||
      savedColor === 'blue' ||
      savedColor === 'green' ||
      savedColor === 'amber' ||
      savedColor === 'red'
    ) {
      colorTheme = savedColor;
    }
    var savedSpeed = window.localStorage.getItem(SPEED_KEY);
    if (
      savedSpeed === 'fast' ||
      savedSpeed === 'normal' ||
      savedSpeed === 'smooth' ||
      savedSpeed === 'off'
    ) {
      drawerSpeed = savedSpeed;
    }
  } catch (e) {}

  var resolved = pref;
  if (pref === 'system') {
    var prefersDark =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    resolved = prefersDark ? 'dark' : 'light';
  }

  var speedMap = { fast: '120ms', normal: '200ms', smooth: '320ms', off: '0ms' };
  var root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.themePref = pref;
  root.dataset.colorTheme = colorTheme;
  root.dataset.drawerSpeed = drawerSpeed;
  root.style.setProperty('--drawer-duration', speedMap[drawerSpeed] || '200ms');

  var langPref = '';
  try {
    langPref = window.localStorage.getItem('agy.web.locale') || '';
  } catch (e) {}
  var effectiveLang = (langPref || (typeof navigator !== 'undefined' && navigator.language) || 'en').toLowerCase();
  var isZh = effectiveLang.indexOf('zh') === 0;
  if (langPref) {
    root.lang = langPref;
  }

  var initBootWatchdog = function () {
    try {
      var splash = document.getElementById('agy-web-boot-splash');
      if (!splash) return;
      var textEl = document.getElementById('agy-web-boot-text');
      var alertEl = document.getElementById('agy-web-boot-alert');
      var alertTextEl = document.getElementById('agy-web-boot-alert-text');
      var retryBtn = document.getElementById('agy-web-boot-retry');
      if (isZh) {
        if (textEl) textEl.textContent = '正在加载工作台…';
        if (retryBtn) retryBtn.textContent = '重新加载';
      }
      if (retryBtn) {
        retryBtn.addEventListener('click', function () {
          window.location.reload();
        });
      }
      var showAlert = function (msg) {
        if (!document.getElementById('agy-web-boot-splash') || !alertEl || !alertTextEl) return;
        alertTextEl.textContent = msg;
        alertEl.hidden = false;
      };
      window.setTimeout(function () {
        showAlert(
          isZh
            ? '页面加载时间较长，请检查网络连接或点击重新加载'
            : 'Loading is taking longer than expected. Check your connection or reload.'
        );
      }, 12000);
      window.addEventListener('error', function () {
        showAlert(
          isZh
            ? '前端资源加载失败，请点击重新加载重试'
            : 'Failed to load workbench resources. Please reload.'
        );
      });
    } catch (e) {}
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initBootWatchdog, { once: true });
  } else {
    initBootWatchdog();
  }
})();
