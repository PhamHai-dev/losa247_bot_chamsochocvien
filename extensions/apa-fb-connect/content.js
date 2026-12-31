// Bridge between APA.AI Portal (/channels) and the APA.AI Chrome Extension
(function () {
  const origin = window.location.origin;

  function announceReady() {
    document.documentElement.dataset.apaFbExt = '1.0.0';
    window.postMessage({ type: 'APA_FB_EXT_READY', version: '1.0.0' }, origin);
  }

  announceReady();

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== origin) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'APA_FB_EXT_PING') {
      announceReady();
      return;
    }

    if (data.type === 'APA_FB_EXT_CHECK_LOGIN') {
      chrome.runtime.sendMessage({ type: 'APA_EXT_GET_FB_STATUS' }, (resp) => {
        window.postMessage(
          {
            type: 'APA_FB_EXT_LOGIN_STATUS',
            loggedIn: Boolean(resp && resp.loggedIn),
            uid: (resp && resp.uid) || null,
            error: (resp && resp.error) || null,
          },
          origin
        );
      });
      return;
    }

    if (data.type === 'APA_FB_EXT_REQUEST_CONNECT') {
      chrome.runtime.sendMessage({ type: 'APA_EXT_GET_FB_COOKIES' }, (resp) => {
        if (chrome.runtime.lastError || !resp) {
          window.postMessage(
            {
              type: 'APA_FB_EXT_COOKIES_RESULT',
              ok: false,
              error: 'Không thể kết nối tới tiện ích Chrome. Hãy tải lại trang.',
            },
            origin
          );
          return;
        }
        window.postMessage(
          {
            type: 'APA_FB_EXT_COOKIES_RESULT',
            ok: Boolean(resp.ok),
            uid: resp.uid || null,
            cookies: resp.cookies || [],
            userAgent: resp.userAgent || navigator.userAgent,
            error: resp.error || null,
          },
          origin
        );
      });
    }
  });
})();
