async function readFacebookSession() {
  const [fbCookies, msCookies] = await Promise.all([
    chrome.cookies.getAll({ domain: 'facebook.com' }),
    chrome.cookies.getAll({ domain: 'messenger.com' }),
  ]);

  const byName = new Map();
  // Prefer facebook.com cookies first, fill remaining from messenger.com
  for (const c of [...msCookies, ...fbCookies]) {
    if (!c.name || c.value === undefined || c.value === null) continue;
    byName.set(c.name, {
      name: c.name,
      value: c.value,
      domain: c.domain || '.facebook.com',
      path: c.path || '/',
      secure: Boolean(c.secure),
      httpOnly: Boolean(c.httpOnly),
      ...(typeof c.expirationDate === 'number' ? { expirationDate: c.expirationDate } : {}),
    });
  }

  const cookies = Array.from(byName.values());
  const cUser = byName.get('c_user');
  const xs = byName.get('xs');

  if (!cUser || !xs || !cUser.value || !xs.value) {
    return {
      ok: false,
      loggedIn: false,
      uid: null,
      error: 'Bạn chưa đăng nhập Facebook trên Chrome này. Hãy mở facebook.com và đăng nhập trước.',
    };
  }

  return {
    ok: true,
    loggedIn: true,
    uid: String(cUser.value),
    cookies,
    userAgent: navigator.userAgent,
  };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return;

  if (msg.type === 'APA_EXT_PING') {
    sendResponse({ installed: true, version: '1.0.0' });
    return;
  }

  if (msg.type === 'APA_EXT_GET_FB_STATUS') {
    readFacebookSession()
      .then((res) => sendResponse({ ok: res.ok, loggedIn: res.loggedIn, uid: res.uid, error: res.error || null }))
      .catch(() => sendResponse({ ok: false, loggedIn: false, uid: null, error: 'Không thể kiểm tra phiên Facebook.' }));
    return true;
  }

  if (msg.type === 'APA_EXT_GET_FB_COOKIES') {
    readFacebookSession()
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ ok: false, error: 'Không thể đọc phiên Facebook từ Chrome.' }));
    return true;
  }

  if (msg.type === 'APA_EXT_SYNC_TO_PORTAL') {
    (async () => {
      try {
        const session = await readFacebookSession();
        if (!session.ok) {
          sendResponse({ ok: false, error: session.error });
          return;
        }
        const baseUrl = String(msg.portalUrl || 'http://localhost:3100').trim().replace(/\/+$/, '');
        const proxyUrl = String(msg.proxyUrl || '').trim();
        const res = await fetch(`${baseUrl}/api/channels`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'fb_cookie_login',
            cookies_json: session.cookies,
            proxy_url: proxyUrl || null,
            user_agent: session.userAgent,
          }),
        });
        let data = {};
        try {
          data = await res.json();
        } catch {
          data = {};
        }
        if (!res.ok) {
          sendResponse({ ok: false, error: data.detail || data.error || 'Đăng nhập thất bại' });
          return;
        }
        sendResponse({ ok: true, uid: data.uid || session.uid });
      } catch (err) {
        sendResponse({
          ok: false,
          error: 'Không kết nối được tới APA.AI Portal. Kiểm tra lại địa chỉ Portal đang chạy.',
        });
      }
    })();
    return true;
  }
});
