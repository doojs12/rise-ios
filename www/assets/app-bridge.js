// Rise app bridge: open TikTok Studio / external links outside the WebView.
(function () {
  function openExternal(url) {
    var Cap = window.Capacitor;
    if (Cap && Cap.Plugins && Cap.Plugins.Browser) {
      Cap.Plugins.Browser.open({ url: url });
    } else {
      window.open(url, '_system');
    }
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (/^https?:\/\//.test(href) && !href.includes('risehd.pages.dev')) {
      e.preventDefault();
      openExternal(href);
    }
  }, true);
  // Buttons that navigate via location to TikTok Studio
  var origOpen = window.open;
  window.open = function (url) {
    if (url && /tiktok\.com/.test(url)) { openExternal(url); return null; }
    return origOpen.apply(window, arguments);
  };
})();
