'use client';

import { useCallback, useEffect, useState } from 'react';
import { IconDownload, IconPlus, IconUpload } from '../../components/Icons';

type ConfiguredGroup = {
  group_id: string;
  platform: 'zalo' | 'facebook';
  external_group_id: string;
  display_name: string;
  course_id: string;
  enabled: boolean;
  approved: boolean;
};

const COURSE_OPTIONS = [
  { id: 'course-general', label: 'Chung toàn APA' },
  { id: 'course-autocad', label: 'AutoCAD' },
  { id: 'course-photoshop', label: 'Photoshop' },
  { id: 'course-sketchup', label: 'SketchUp' },
  { id: 'course-revit', label: 'Revit' },
  { id: 'course-3dsmax', label: '3dsMax' },
  { id: 'course-blender', label: 'Blender' },
  { id: 'course-plugin', label: 'Plugin APA' },
];

type ChannelsState = {
  zalo: {
    health: any;
    qr: { status: string; image: string | null; scannedName: string | null; error: string | null };
    live_groups: Array<{ id: string; name: string; total_member: number }>;
  };
  facebook: {
    health: any;
    live_groups: Array<{ id: string; name: string; is_group: boolean; thread_type: string }>;
  };
  configured: {
    internal_groups: { zalo?: string; facebook?: string };
    dm_enabled?: { zalo?: boolean; facebook?: boolean };
    groups: ConfiguredGroup[];
  };
};

export default function ChannelsPage() {
  const [tab, setTab] = useState<'accounts' | 'groups'>('accounts');
  const [state, setState] = useState<ChannelsState | null>(null);
  const [notice, setNotice] = useState('');

  const [showZaloCookie, setShowZaloCookie] = useState(false);
  const [zaloCookie, setZaloCookie] = useState('');
  const [zaloImei, setZaloImei] = useState('');
  const [zaloUa, setZaloUa] = useState('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');

  const [fbCookiesJson, setFbCookiesJson] = useState('');
  const [fbProxyUrl, setFbProxyUrl] = useState('');
  const [fbLoggingIn, setFbLoggingIn] = useState(false);
  const [showFbManual, setShowFbManual] = useState(false);
  const [showFbExtGuide, setShowFbExtGuide] = useState(false);
  const [fbExtReady, setFbExtReady] = useState(false);
  const [fbExtUid, setFbExtUid] = useState<string | null>(null);

  const [manualPlatform, setManualPlatform] = useState<'zalo' | 'facebook'>('zalo');
  const [manualGroupId, setManualGroupId] = useState('');
  const [manualGroupName, setManualGroupName] = useState('');
  const [manualCourseId, setManualCourseId] = useState('course-general');

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/channels', { cache: 'no-store' });
      setState(await res.json());
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 3500);
    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const d = event.data;
      if (!d || typeof d !== 'object') return;
      if (d.type === 'APA_FB_EXT_READY') {
        setFbExtReady(true);
        window.postMessage({ type: 'APA_FB_EXT_CHECK_LOGIN' }, window.location.origin);
      } else if (d.type === 'APA_FB_EXT_LOGIN_STATUS') {
        setFbExtReady(true);
        setFbExtUid(d.loggedIn ? d.uid : null);
      }
    };
    window.addEventListener('message', onMessage);
    if (document.documentElement.dataset.apaFbExt) {
      setFbExtReady(true);
    }
    window.postMessage({ type: 'APA_FB_EXT_PING' }, window.location.origin);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  async function callAction(payload: Record<string, any>, successMsg?: string) {
    setNotice('');
    const res = await fetch('/api/channels', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      setNotice(`Lỗi: ${json.detail ?? json.error ?? 'Thao tác thất bại'}`);
    } else if (successMsg) {
      setNotice(successMsg);
    }
    await refresh();
    return { ok: res.ok, json };
  }

  async function handleFbFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFbCookiesJson(await file.text());
    setNotice(`Đã nạp "${file.name}".`);
    e.target.value = '';
  }

  async function handleFbQuickConnect() {
    if (!fbExtReady) {
      setShowFbExtGuide((v) => !v);
      return;
    }
    setNotice('');
    setFbLoggingIn(true);
    try {
      const extResult = await new Promise<{
        ok: boolean;
        cookies?: any[];
        userAgent?: string;
        error?: string;
      }>((resolve) => {
        const timeout = setTimeout(() => {
          window.removeEventListener('message', handler);
          resolve({ ok: false, error: 'Không nhận được phản hồi từ tiện ích Chrome. Hãy tải lại trang.' });
        }, 8000);
        const handler = (event: MessageEvent) => {
          if (event.source !== window || event.origin !== window.location.origin) return;
          const d = event.data;
          if (d && d.type === 'APA_FB_EXT_COOKIES_RESULT') {
            clearTimeout(timeout);
            window.removeEventListener('message', handler);
            resolve({ ok: Boolean(d.ok), cookies: d.cookies, userAgent: d.userAgent, error: d.error });
          }
        };
        window.addEventListener('message', handler);
        window.postMessage({ type: 'APA_FB_EXT_REQUEST_CONNECT' }, window.location.origin);
      });

      if (!extResult.ok || !extResult.cookies?.length) {
        setNotice(extResult.error || 'Chưa đăng nhập Facebook trên Chrome.');
        return;
      }

      await callAction(
        {
          action: 'fb_cookie_login',
          cookies_json: extResult.cookies,
          proxy_url: fbProxyUrl,
          user_agent: extResult.userAgent || navigator.userAgent,
        },
        'Đã kết nối Facebook Live bằng Chrome!'
      );
    } finally {
      setFbLoggingIn(false);
    }
  }

  async function handleFbLogin() {
    if (!fbCookiesJson.trim()) {
      setNotice('Vui lòng dán Cookies JSON hoặc tải file cookies.json.');
      return;
    }
    setFbLoggingIn(true);
    try {
      await callAction(
        {
          action: 'fb_cookie_login',
          cookies_json: fbCookiesJson,
          proxy_url: fbProxyUrl,
          user_agent: navigator.userAgent,
        },
        'Đã kết nối Facebook Live!'
      );
    } finally {
      setFbLoggingIn(false);
    }
  }

  function findConfigured(platform: 'zalo' | 'facebook', extId: string) {
    return state?.configured?.groups?.find((g) => g.platform === platform && g.external_group_id === extId);
  }

  const zaloLive = Boolean(state?.zalo?.health?.live_connected);
  const fbLive = Boolean(state?.facebook?.health?.live_connected);
  const zaloDmOn = state?.configured?.dm_enabled?.zalo ?? true;
  const fbDmOn = state?.configured?.dm_enabled?.facebook ?? true;
  const qr = state?.zalo?.qr;
  const totalGroups = (state?.zalo?.live_groups?.length ?? 0) + (state?.facebook?.live_groups?.length ?? 0);

  return (
    <main className="cx-page">
      <div className="cx-page-header">
        <h1 className="cx-h1">Kết nối &amp; Nhóm</h1>
      </div>

      {/* Cognexa Underline Tabs */}
      <div className="cx-tabs">
        <button type="button" onClick={() => setTab('accounts')} className={`cx-tab${tab === 'accounts' ? ' active' : ''}`}>
          Tài khoản &amp; DM 1-1
        </button>
        <button type="button" onClick={() => setTab('groups')} className={`cx-tab${tab === 'groups' ? ' active' : ''}`}>
          Nhóm lớp &amp; Nội Bộ
          <span className="cx-tab-count">{totalGroups}</span>
        </button>
      </div>

      {notice && <div className="cx-notice">{notice}</div>}

      {tab === 'accounts' ? (
        <div className="cx-grid-2">
          {/* Zalo Card */}
          <section className="cx-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="cx-avatar" style={{ background: 'var(--blue-soft)', color: 'var(--blue)' }}>ZL</span>
                <div>
                  <h2 className="cx-h2">Zalo Cá Nhân</h2>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                    {zaloLive ? `UID: ${state?.zalo?.health?.own_id ?? '-'}` : 'Chưa kết nối'}
                  </div>
                </div>
              </div>
              <span className={`cx-badge ${zaloLive ? 'green' : ''}`}>
                <span className="cx-badge-dot" />
                {zaloLive ? 'LIVE' : 'MOCK'}
              </span>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
              <button
                type="button"
                onClick={() => callAction({ action: 'zalo_qr_start' }, 'Đang tạo mã QR Zalo...')}
                className="cx-btn cx-btn-primary"
              >
                Tạo mã QR Zalo
              </button>
              <button type="button" onClick={() => setShowZaloCookie(!showZaloCookie)} className="cx-btn cx-btn-secondary">
                {showZaloCookie ? 'Ẩn Cookie' : 'Cookie + IMEI'}
              </button>
              {zaloLive && (
                <button
                  type="button"
                  onClick={() => callAction({ action: 'zalo_logout', delete_session: true }, 'Đã đăng xuất Zalo.')}
                  className="cx-btn cx-btn-danger"
                >
                  Đăng xuất
                </button>
              )}
            </div>

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--surface-alt)',
                border: '1px solid var(--border)',
              }}
            >
              <span style={{ fontSize: 13, fontWeight: 500 }}>Tin nhắn riêng (DM 1-1)</span>
              <button
                type="button"
                onClick={() =>
                  callAction(
                    { action: 'set_dm_config', platform: 'zalo', enabled: !zaloDmOn },
                    !zaloDmOn ? 'Đã bật DM 1-1 Zalo.' : 'Đã tắt DM 1-1 Zalo.'
                  )
                }
                className={`cx-btn cx-btn-sm ${zaloDmOn ? 'cx-btn-green' : 'cx-btn-secondary'}`}
              >
                {zaloDmOn ? 'Đang bật' : 'Đang tắt'}
              </button>
            </div>

            {qr && qr.status !== 'idle' && qr.status !== 'connected' && (
              <div style={{ marginTop: 14, padding: 14, borderRadius: 8, border: '1px solid var(--primary-border)', background: 'var(--surface-alt)', textAlign: 'center' }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--primary)', marginBottom: 8 }}>
                  QR: {qr.status} {qr.scannedName ? `(${qr.scannedName})` : ''}
                </div>
                {qr.image && (
                  <img
                    src={qr.image.startsWith('data:') ? qr.image : `data:image/png;base64,${qr.image}`}
                    alt="Zalo QR"
                    style={{ width: 196, height: 196, borderRadius: 8, background: '#fff', padding: 6 }}
                  />
                )}
                {qr.error && <div style={{ color: 'var(--rose)', fontSize: 12, marginTop: 6 }}>{qr.error}</div>}
              </div>
            )}

            {showZaloCookie && (
              <div style={{ display: 'grid', gap: 8, marginTop: 14, padding: 12, borderRadius: 8, background: 'var(--surface-alt)', border: '1px solid var(--border)' }}>
                <textarea rows={3} value={zaloCookie} onChange={(e) => setZaloCookie(e.target.value)} placeholder="Zalo Cookie JSON..." className="cx-input" />
                <input value={zaloImei} onChange={(e) => setZaloImei(e.target.value)} placeholder="IMEI..." className="cx-input" />
                <input value={zaloUa} onChange={(e) => setZaloUa(e.target.value)} placeholder="User-Agent..." className="cx-input" />
                <button
                  type="button"
                  onClick={() => callAction({ action: 'zalo_cookie_login', cookie: zaloCookie, imei: zaloImei, userAgent: zaloUa }, 'Đã kết nối Zalo!')}
                  className="cx-btn cx-btn-primary"
                >
                  Kết nối Zalo
                </button>
              </div>
            )}

            {state?.zalo?.health?.last_error && (
              <p style={{ color: 'var(--rose)', fontSize: 12, margin: '10px 0 0' }}>{state.zalo.health.last_error}</p>
            )}
          </section>

          {/* Facebook Card */}
          <section className="cx-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="cx-avatar" style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}>FB</span>
                <div>
                  <h2 className="cx-h2">Facebook Cá Nhân</h2>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                    {fbLive ? `UID: ${state?.facebook?.health?.uid ?? '-'}` : 'Chưa kết nối'}
                  </div>
                </div>
              </div>
              <span className={`cx-badge ${fbLive ? 'green' : ''}`}>
                <span className="cx-badge-dot" />
                {fbLive ? 'LIVE' : 'MOCK'}
              </span>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
              <button
                type="button"
                disabled={fbLoggingIn}
                onClick={handleFbQuickConnect}
                className="cx-btn cx-btn-primary"
              >
                {fbLoggingIn ? 'Đang kết nối...' : 'Kết nối nhanh (Chrome)'}
              </button>
              <a
                href="/downloads/apa-fb-connect-extension.zip"
                download="apa-fb-connect-extension.zip"
                className="cx-btn cx-btn-secondary"
              >
                <IconDownload size={13} /> Tải Extension
              </a>
              <button
                type="button"
                onClick={() => setShowFbManual((v) => !v)}
                className="cx-btn cx-btn-secondary"
              >
                Cookies thủ công
              </button>
              {fbLive && (
                <button
                  type="button"
                  onClick={() => callAction({ action: 'fb_logout', delete_cookies: true }, 'Đã đăng xuất Facebook.')}
                  className="cx-btn cx-btn-danger"
                >
                  Đăng xuất
                </button>
              )}
            </div>

            {fbExtReady && !fbLive && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '8px 11px',
                  borderRadius: 8,
                  marginBottom: 12,
                  background: fbExtUid ? 'var(--green-soft)' : 'var(--surface-alt)',
                  border: '1px solid var(--border)',
                  fontSize: 12,
                  color: fbExtUid ? 'var(--green)' : 'var(--secondary)',
                }}
              >
                <span>
                  {fbExtUid
                    ? `Chrome Extension sẵn sàng • Facebook UID: ${fbExtUid}`
                    : 'Chrome Extension đã cài — hãy đăng nhập facebook.com trên Chrome trước.'}
                </span>
              </div>
            )}

            {showFbExtGuide && !fbExtReady && (
              <div
                style={{
                  padding: 12,
                  borderRadius: 10,
                  marginBottom: 12,
                  background: 'var(--surface-alt)',
                  border: '1px solid var(--primary-border)',
                  fontSize: 12,
                  lineHeight: 1.6,
                  color: 'var(--secondary)',
                }}
              >
                <div style={{ fontWeight: 600, color: 'var(--text)', marginBottom: 4 }}>Cài nhanh Extension APA.AI (1 lần duy nhất):</div>
                <div>1. Bấm <strong>Tải Extension</strong> ở trên và giải nén file zip.</div>
                <div>2. Mở <code>chrome://extensions</code> → bật <strong>Developer mode</strong> → bấm <strong>Load unpacked</strong> → chọn thư mục vừa giải nén.</div>
                <div>3. Tải lại trang này rồi bấm <strong>Kết nối nhanh (Chrome)</strong>.</div>
              </div>
            )}

            {showFbManual && (
              <div style={{ display: 'grid', gap: 8, marginBottom: 14, padding: 12, borderRadius: 10, background: 'var(--surface-alt)', border: '1px solid var(--border)' }}>
                <input value={fbProxyUrl} onChange={(e) => setFbProxyUrl(e.target.value)} placeholder="Static Proxy VN (http://user:pass@ip:port)" className="cx-input" />
                <textarea
                  rows={3}
                  value={fbCookiesJson}
                  onChange={(e) => setFbCookiesJson(e.target.value)}
                  placeholder="Dán JSON Cookies Facebook..."
                  className="cx-input"
                  style={{ fontFamily: 'monospace', fontSize: 12 }}
                />
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" disabled={fbLoggingIn} onClick={handleFbLogin} className="cx-btn cx-btn-primary cx-btn-sm">
                    {fbLoggingIn ? 'Đang kết nối...' : 'Kết nối bằng JSON'}
                  </button>
                  <label className="cx-btn cx-btn-secondary cx-btn-sm">
                    <IconUpload size={13} /> Tải cookies.json
                    <input type="file" accept=".json,.txt" onChange={handleFbFileUpload} style={{ display: 'none' }} />
                  </label>
                </div>
              </div>
            )}

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--surface-alt)',
                border: '1px solid var(--border)',
              }}
            >
              <span style={{ fontSize: 13, fontWeight: 500 }}>Tin nhắn riêng (DM 1-1)</span>
              <button
                type="button"
                onClick={() =>
                  callAction(
                    { action: 'set_dm_config', platform: 'facebook', enabled: !fbDmOn },
                    !fbDmOn ? 'Đã bật DM 1-1 Facebook.' : 'Đã tắt DM 1-1 Facebook.'
                  )
                }
                className={`cx-btn cx-btn-sm ${fbDmOn ? 'cx-btn-green' : 'cx-btn-secondary'}`}
              >
                {fbDmOn ? 'Đang bật' : 'Đang tắt'}
              </button>
            </div>

            {state?.facebook?.health?.last_error && (
              <p style={{ color: 'var(--rose)', fontSize: 12, margin: '10px 0 0' }}>
                {state.facebook.health.last_error.includes('AuthenticationError') ||
                state.facebook.health.last_error.includes('ValidationError') ||
                state.facebook.health.last_error.includes('fb_cookies.json')
                  ? 'Đăng nhập thất bại'
                  : state.facebook.health.last_error}
              </p>
            )}
          </section>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="cx-grid-2">
            {/* Zalo Groups */}
            <section className="cx-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <h2 className="cx-h2">Nhóm Zalo ({state?.zalo?.live_groups?.length ?? 0})</h2>
                <span className="cx-badge blue">Nội Bộ: {state?.configured?.internal_groups?.zalo ?? '—'}</span>
              </div>
              <div style={{ display: 'grid', gap: 8, maxHeight: 430, overflowY: 'auto' }}>
                {(state?.zalo?.live_groups ?? []).length === 0 ? (
                  <div style={{ fontSize: 13, color: 'var(--muted)' }}>Chưa có nhóm Zalo nào.</div>
                ) : (
                  (state?.zalo?.live_groups ?? []).map((g) => {
                    const cfg = findConfigured('zalo', g.id);
                    const isEnabled = Boolean(cfg?.enabled);
                    const isInternal = state?.configured?.internal_groups?.zalo === g.id;
                    return (
                      <div
                        key={g.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 8,
                          padding: '9px 11px',
                          borderRadius: 8,
                          background: 'var(--surface-alt)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div className="cx-ellipsis" style={{ fontWeight: 600, fontSize: 13 }}>{g.name}</div>
                          <div style={{ fontSize: 11, color: 'var(--muted)' }}>{g.id} • {g.total_member} TV</div>
                        </div>
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center', flexShrink: 0 }}>
                          <select
                            value={cfg?.course_id || 'course-general'}
                            onChange={(e) =>
                              callAction(
                                { action: 'upsert_group', platform: 'zalo', external_group_id: g.id, display_name: g.name, course_id: e.target.value, enabled: isEnabled },
                                `Đã đổi bộ môn "${g.name}".`
                              )
                            }
                            className="cx-input"
                            style={{ width: 122, minHeight: 28, padding: '2px 6px', fontSize: 11 }}
                          >
                            {COURSE_OPTIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                          </select>
                          <button
                            type="button"
                            onClick={() =>
                              callAction(
                                { action: 'upsert_group', platform: 'zalo', external_group_id: g.id, display_name: g.name, course_id: cfg?.course_id || 'course-general', enabled: !isEnabled },
                                `${!isEnabled ? 'Đã bật' : 'Đã tắt'} Bot trong "${g.name}".`
                              )
                            }
                            className={`cx-btn cx-btn-sm ${isEnabled ? 'cx-btn-green' : 'cx-btn-secondary'}`}
                          >
                            {isEnabled ? '✓ Bật' : 'Bật Bot'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              callAction(
                                { action: 'set_internal_group', platform: 'zalo', external_group_id: g.id, display_name: g.name },
                                `Đã đặt "${g.name}" làm Group Nội Bộ Zalo.`
                              )
                            }
                            className={`cx-btn cx-btn-sm ${isInternal ? 'cx-btn-danger' : 'cx-btn-secondary'}`}
                          >
                            Nội Bộ
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            {/* Facebook Groups */}
            <section className="cx-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <h2 className="cx-h2">Nhóm Messenger ({state?.facebook?.live_groups?.length ?? 0})</h2>
                <span className="cx-badge violet">Nội Bộ: {state?.configured?.internal_groups?.facebook ?? '—'}</span>
              </div>
              <div style={{ display: 'grid', gap: 8, maxHeight: 430, overflowY: 'auto' }}>
                {(state?.facebook?.live_groups ?? []).length === 0 ? (
                  <div style={{ fontSize: 13, color: 'var(--muted)' }}>Chưa có nhóm Messenger nào.</div>
                ) : (
                  (state?.facebook?.live_groups ?? []).map((g) => {
                    const cfg = findConfigured('facebook', g.id);
                    const isEnabled = Boolean(cfg?.enabled);
                    const isInternal = state?.configured?.internal_groups?.facebook === g.id;
                    return (
                      <div
                        key={g.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 8,
                          padding: '9px 11px',
                          borderRadius: 8,
                          background: 'var(--surface-alt)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div className="cx-ellipsis" style={{ fontWeight: 600, fontSize: 13 }}>{g.name}</div>
                          <div style={{ fontSize: 11, color: 'var(--muted)' }}>{g.id}</div>
                        </div>
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center', flexShrink: 0 }}>
                          <select
                            value={cfg?.course_id || 'course-general'}
                            onChange={(e) =>
                              callAction(
                                { action: 'upsert_group', platform: 'facebook', external_group_id: g.id, display_name: g.name, course_id: e.target.value, enabled: isEnabled },
                                `Đã đổi bộ môn "${g.name}".`
                              )
                            }
                            className="cx-input"
                            style={{ width: 122, minHeight: 28, padding: '2px 6px', fontSize: 11 }}
                          >
                            {COURSE_OPTIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                          </select>
                          <button
                            type="button"
                            onClick={() =>
                              callAction(
                                { action: 'upsert_group', platform: 'facebook', external_group_id: g.id, display_name: g.name, course_id: cfg?.course_id || 'course-general', enabled: !isEnabled },
                                `${!isEnabled ? 'Đã bật' : 'Đã tắt'} Bot trong "${g.name}".`
                              )
                            }
                            className={`cx-btn cx-btn-sm ${isEnabled ? 'cx-btn-green' : 'cx-btn-secondary'}`}
                          >
                            {isEnabled ? '✓ Bật' : 'Bật Bot'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              callAction(
                                { action: 'set_internal_group', platform: 'facebook', external_group_id: g.id, display_name: g.name },
                                `Đã đặt "${g.name}" làm Group Nội Bộ Messenger.`
                              )
                            }
                            className={`cx-btn cx-btn-sm ${isInternal ? 'cx-btn-danger' : 'cx-btn-secondary'}`}
                          >
                            Nội Bộ
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </div>

          {/* Manual Group ID */}
          <section className="cx-card">
            <h2 className="cx-h2" style={{ marginBottom: 12 }}>Thêm thủ công Group ID / Thread ID</h2>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <select value={manualPlatform} onChange={(e) => setManualPlatform(e.target.value as any)} className="cx-input" style={{ width: 140 }}>
                <option value="zalo">Zalo</option>
                <option value="facebook">Messenger</option>
              </select>
              <select value={manualCourseId} onChange={(e) => setManualCourseId(e.target.value)} className="cx-input" style={{ width: 160 }}>
                {COURSE_OPTIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
              <input value={manualGroupId} onChange={(e) => setManualGroupId(e.target.value)} placeholder="Group ID / Thread ID..." className="cx-input" style={{ flex: 1, minWidth: 180 }} />
              <input value={manualGroupName} onChange={(e) => setManualGroupName(e.target.value)} placeholder="Tên nhóm..." className="cx-input" style={{ flex: 1, minWidth: 180 }} />
              <button
                type="button"
                onClick={() => {
                  if (!manualGroupId.trim()) return;
                  callAction(
                    { action: 'upsert_group', platform: manualPlatform, external_group_id: manualGroupId.trim(), display_name: manualGroupName.trim() || manualGroupId.trim(), course_id: manualCourseId, enabled: true },
                    `Đã bật Bot cho nhóm ${manualGroupId.trim()}.`
                  );
                  setManualGroupId('');
                  setManualGroupName('');
                }}
                className="cx-btn cx-btn-primary"
              >
                <IconPlus size={13} /> Bật Bot
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!manualGroupId.trim()) return;
                  callAction(
                    { action: 'set_internal_group', platform: manualPlatform, external_group_id: manualGroupId.trim(), display_name: manualGroupName.trim() || '[NỘI BỘ] CTV & GV' },
                    `Đã đặt ${manualGroupId.trim()} làm Group Nội Bộ.`
                  );
                  setManualGroupId('');
                  setManualGroupName('');
                }}
                className="cx-btn cx-btn-danger"
              >
                Đặt Nội Bộ
              </button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
