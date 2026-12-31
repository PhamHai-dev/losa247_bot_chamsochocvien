const portalUrlEl = document.getElementById('portalUrl');
const proxyUrlEl = document.getElementById('proxyUrl');
const fbBadgeEl = document.getElementById('fbBadge');
const fbStatusEl = document.getElementById('fbStatus');
const connectBtn = document.getElementById('connectBtn');
const openFbBtn = document.getElementById('openFbBtn');
const resultMsgEl = document.getElementById('resultMsg');

function showMsg(text, isOk) {
  resultMsgEl.textContent = text;
  resultMsgEl.className = `msg show ${isOk ? 'ok' : 'err'}`;
}

async function init() {
  const saved = await chrome.storage.local.get(['portalUrl', 'proxyUrl']);
  portalUrlEl.value = saved.portalUrl || 'http://localhost:3100';
  proxyUrlEl.value = saved.proxyUrl || '';

  document.querySelectorAll('.pill[data-url]').forEach((btn) => {
    btn.addEventListener('click', () => {
      portalUrlEl.value = btn.getAttribute('data-url') || '';
      chrome.storage.local.set({ portalUrl: portalUrlEl.value });
    });
  });

  openFbBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: 'https://www.facebook.com/' });
  });

  chrome.runtime.sendMessage({ type: 'APA_EXT_GET_FB_STATUS' }, (resp) => {
    if (resp && resp.loggedIn) {
      fbBadgeEl.textContent = 'Đã đăng nhập';
      fbBadgeEl.className = 'badge ok';
      fbStatusEl.textContent = `Sẵn sàng đồng bộ tài khoản Facebook (UID: ${resp.uid}).`;
      openFbBtn.style.display = 'none';
    } else {
      fbBadgeEl.textContent = 'Chưa đăng nhập';
      fbBadgeEl.className = 'badge warn';
      fbStatusEl.textContent = 'Hãy đăng nhập facebook.com trên Chrome rồi bấm Kết nối.';
      openFbBtn.style.display = 'block';
    }
  });
}

connectBtn.addEventListener('click', async () => {
  const portalUrl = portalUrlEl.value.trim() || 'http://localhost:3100';
  const proxyUrl = proxyUrlEl.value.trim();
  await chrome.storage.local.set({ portalUrl, proxyUrl });

  connectBtn.disabled = true;
  connectBtn.textContent = 'Đang đồng bộ...';
  resultMsgEl.className = 'msg';

  chrome.runtime.sendMessage(
    { type: 'APA_EXT_SYNC_TO_PORTAL', portalUrl, proxyUrl },
    (resp) => {
      connectBtn.disabled = false;
      connectBtn.textContent = 'Kết nối Facebook sang APA.AI';
      if (chrome.runtime.lastError || !resp) {
        showMsg('Đăng nhập thất bại', false);
        return;
      }
      if (resp.ok) {
        showMsg(`Đã kết nối Facebook Live thành công (UID: ${resp.uid})!`, true);
      } else {
        showMsg(resp.error || 'Đăng nhập thất bại', false);
      }
    }
  );
});

init();
