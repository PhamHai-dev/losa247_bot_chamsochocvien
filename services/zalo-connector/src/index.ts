/**
 * ARC-02 Zalo Connector — LIVE RFS-ADRENO/zca-js Adapter + Mock POC support
 * Features:
 * - Live QR login via Web UI (POST /auth/qr/start -> GET /auth/qr/status) with auto-save to /run/secrets/zalo_session.json
 * - Live Cookie + IMEI + User-Agent login (POST /auth/cookie) & auto-reconnect on startup
 * - Real-time message listener forwarding ARC-14 normalized events to BOT_CORE_URL/events/messages
 * - Real group discovery (GET /groups) via getAllGroups + getGroupInfo
 * - Real outbound send (POST /messages/send) with idempotency dedupe & daily rate limit
 * - Web session conflict detection (listener 'closed' -> reports web_conflict to bot-core)
 */

import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import * as zcaImport from 'zca-js';

const zcaPkg: any = (zcaImport as any).Zalo ? zcaImport : (zcaImport as any).default ?? zcaImport;
const ZaloCtor = zcaPkg.Zalo;
const THREAD_USER = zcaPkg.ThreadType?.User ?? 0;
const THREAD_GROUP = zcaPkg.ThreadType?.Group ?? 1;
const QR_EVENT = {
  QRCodeGenerated: zcaPkg.LoginQRCallbackEventType?.QRCodeGenerated ?? 0,
  QRCodeExpired: zcaPkg.LoginQRCallbackEventType?.QRCodeExpired ?? 1,
  QRCodeScanned: zcaPkg.LoginQRCallbackEventType?.QRCodeScanned ?? 2,
  QRCodeDeclined: zcaPkg.LoginQRCallbackEventType?.QRCodeDeclined ?? 3,
  GotLoginInfo: zcaPkg.LoginQRCallbackEventType?.GotLoginInfo ?? 4,
};

const PORT = Number(process.env.PORT ?? 8002);
const BOT_CORE_URL = (process.env.BOT_CORE_URL ?? 'http://bot-core:8000').replace(/\/$/, '');
const SERVICE_TOKEN = process.env.INTERNAL_SERVICE_TOKEN ?? 'change-me-strong-random-token-32chars';
const INITIAL_MOCK_MODE = (process.env.ZALO_MOCK_MODE ?? 'true').toLowerCase() === 'true';
const ACCOUNT_ID = process.env.ZALO_ACCOUNT_ID ?? 'dev-zalo-01';
const SESSION_FILE = process.env.ZALO_SESSION_FILE ?? '/run/secrets/zalo_session.json';
const DAILY_SEND_LIMIT = Number(process.env.ZALO_DAILY_SEND_LIMIT ?? 200);

const CAPABILITIES = {
  can_send_group: (process.env.ZALO_CAP_CAN_SEND_GROUP ?? 'true').toLowerCase() === 'true',
  can_send_dm: (process.env.ZALO_CAP_CAN_SEND_DM ?? 'true').toLowerCase() === 'true',
  can_mention: (process.env.ZALO_CAP_CAN_MENTION ?? 'true').toLowerCase() === 'true',
};

let liveApi: any = null;
let activeQrAbort: (() => void) | null = null;
// Keep recent raw Zalo message objects (max 500) so outbound replies can natively quote/reply to the exact student message
const recentMessages = new Map<string, any>();
const botSentMsgIds = new Set<string>();

function rememberMessage(msgId: string, rawData: any) {
  if (!msgId || !rawData) return;
  recentMessages.set(msgId, rawData);
  if (recentMessages.size > 500) {
    const oldestKey = recentMessages.keys().next().value;
    if (oldestKey) recentMessages.delete(oldestKey);
  }
}

function rememberBotSentId(msgId: string | number | null | undefined) {
  if (!msgId) return;
  botSentMsgIds.add(String(msgId));
  if (botSentMsgIds.size > 300) {
    const oldest = botSentMsgIds.values().next().value;
    if (oldest) botSentMsgIds.delete(oldest);
  }
}

function extractZaloAttachments(msg: any): Array<{ type: 'image' | 'file' | 'video' | 'audio'; url: string; file_name?: string | null }> {
  const msgType = String(msg?.data?.msgType ?? '').toLowerCase();
  // Pure stickers / GIFs / ecards are decorative noise, NOT real study attachments
  if (msgType.includes('sticker') || msgType.includes('gif') || msgType.includes('ecard')) {
    return [];
  }
  const contentRaw = msg?.data?.content;
  const href = contentRaw && typeof contentRaw === 'object' && typeof contentRaw.href === 'string' ? contentRaw.href.trim() : '';
  const thumb = contentRaw && typeof contentRaw === 'object' && typeof contentRaw.thumb === 'string' ? contentRaw.thumb.trim() : '';
  const title = contentRaw && typeof contentRaw === 'object' && typeof contentRaw.title === 'string' ? contentRaw.title.trim() : '';

  if (msgType.includes('photo') || msgType.includes('image')) {
    return [{ type: 'image', url: href || thumb || 'zalo://photo', file_name: null }];
  }
  if (msgType.includes('file')) {
    let fname: string | null = title || null;
    if (!fname && contentRaw && typeof contentRaw === 'object' && typeof contentRaw.params === 'string') {
      try {
        const parsedParams = JSON.parse(contentRaw.params);
        if (parsedParams?.fileName) fname = String(parsedParams.fileName);
      } catch {
        // ignore
      }
    }
    return [{ type: 'file', url: href || 'zalo://file', file_name: fname }];
  }
  if (msgType.includes('voice') || msgType.includes('audio')) {
    return [{ type: 'audio', url: href || 'zalo://voice', file_name: null }];
  }
  if (msgType.includes('video')) {
    return [{ type: 'video', url: href || thumb || 'zalo://video', file_name: title || null }];
  }
  return [];
}

function extractZaloText(msg: any): string {
  const msgType = String(msg?.data?.msgType ?? '').toLowerCase();
  // Ignore pure stickers / GIFs / reactions
  if (msgType.includes('sticker') || msgType.includes('gif') || msgType.includes('ecard')) {
    return '';
  }
  const contentRaw = msg?.data?.content;
  if (typeof contentRaw === 'string') {
    return contentRaw;
  }
  // Photo/video/file captions or link cards
  if (contentRaw && typeof contentRaw === 'object') {
    if (msgType.includes('photo') || msgType.includes('image') || msgType.includes('video') || msgType.includes('file') || msgType.includes('voice')) {
      const caption = typeof contentRaw.description === 'string' ? contentRaw.description.trim() : '';
      const title = typeof contentRaw.title === 'string' ? contentRaw.title.trim() : '';
      // For photo/video, title is often the user's caption; for file, title is filename (captured in attachment.file_name)
      if (msgType.includes('file')) return caption;
      return (caption || title || '').trim();
    }
    const title = typeof contentRaw.title === 'string' ? contentRaw.title.trim() : '';
    const href = typeof contentRaw.href === 'string' ? contentRaw.href.trim() : '';
    if (title && href && !title.includes(href)) {
      return `${title} ${href}`.trim();
    }
    return title || href || '';
  }
  return '';
}

const state = {
  mockMode: INITIAL_MOCK_MODE,
  connected: false,
  ownId: null as string | null,
  displayName: null as string | null,
  sentToday: 0,
  sentKeys: new Set<string>(),
  lastError: null as string | null,
  qr: {
    status: 'idle' as 'idle' | 'generating' | 'waiting_scan' | 'scanned' | 'connected' | 'expired' | 'declined' | 'error',
    image: null as string | null,
    scannedName: null as string | null,
    error: null as string | null,
    updatedAt: null as string | null,
  },
};

function requireServiceToken(req: Request, res: Response, next: NextFunction) {
  if (req.header('x-service-token') !== SERVICE_TOKEN) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  next();
}

async function reportConnection(
  status: 'connected' | 'disconnected' | 'session_expired' | 'web_conflict' | 'rate_limited',
  detail = ''
) {
  try {
    await fetch(`${BOT_CORE_URL}/events/connection`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Service-Token': SERVICE_TOKEN,
      },
      body: JSON.stringify({
        platform: 'zalo',
        account_id: ACCOUNT_ID,
        status,
        detail,
        occurred_at: new Date().toISOString(),
      }),
    });
  } catch {
    // Non-fatal if bot-core is starting
  }
}

function saveSessionFile(creds: { cookie: unknown; imei: string; userAgent: string }) {
  fs.mkdirSync(path.dirname(SESSION_FILE), { recursive: true });
  fs.writeFileSync(SESSION_FILE, JSON.stringify(creds, null, 2), { mode: 0o600 });
}

function stopLiveApi() {
  if (liveApi) {
    try {
      liveApi.listener.stop();
    } catch {
      // ignore
    }
    liveApi = null;
  }
}

async function attachLiveApi(api: any, sourceLabel: string) {
  stopLiveApi();
  liveApi = api;
  state.mockMode = false;
  state.connected = true;
  state.lastError = null;
  try {
    state.ownId = api.getOwnId();
  } catch {
    state.ownId = null;
  }

  console.log(`[zalo-connector] LIVE connected via ${sourceLabel} (uid=${state.ownId ?? 'unknown'})`);
  await reportConnection('connected', `zca-js LIVE connected (${sourceLabel})`);

  api.listener.on('message', async (msg: any) => {
    try {
      const textContent = extractZaloText(msg);
      const attachments = extractZaloAttachments(msg);
      const isGroup = msg.type === THREAD_GROUP;
      const uidFrom = String(msg?.data?.uidFrom ?? '');
      const isSelf = Boolean(msg.isSelf) || (state.ownId !== null && uidFrom === state.ownId);

      if (isSelf || (!textContent.trim() && attachments.length === 0)) return;

      const rawMentions: any[] = Array.isArray(msg?.data?.mentions) ? msg.data.mentions : [];
      const mentionedBot = state.ownId !== null && rawMentions.some((m) => String(m?.uid) === state.ownId);
      const mentions = mentionedBot ? ['@APA.ai'] : [];
      const quoteObj = msg?.data?.quote;
      const quoteOwner = quoteObj?.ownerId ? String(quoteObj.ownerId) : (quoteObj?.uidFrom ? String(quoteObj.uidFrom) : null);
      const quotedGlobalId = quoteObj?.globalMsgId ? String(quoteObj.globalMsgId) : (quoteObj?.msgId ? String(quoteObj.msgId) : null);
      const replyToBot =
        (state.ownId !== null && quoteOwner === state.ownId) ||
        (quotedGlobalId !== null && botSentMsgIds.has(quotedGlobalId));
      const quotedText =
        typeof quoteObj?.msg === 'string' && quoteObj.msg.trim()
          ? quoteObj.msg.trim()
          : null;
      const quotedSenderName = quoteObj?.fromD ? String(quoteObj.fromD).trim() : null;

      const msgIdStr = String(msg?.data?.msgId ?? msg?.data?.cliMsgId ?? Date.now());
      rememberMessage(msgIdStr, msg?.data);

      const normalized = {
        schema_version: '1.0',
        platform: 'zalo',
        account_id: ACCOUNT_ID,
        conversation_id: String(msg.threadId ?? ''),
        conversation_type: isGroup ? 'group' : 'dm',
        sender_id: uidFrom,
        sender_name: msg?.data?.dName ? String(msg.data.dName) : uidFrom,
        is_self: false,
        message_id: msgIdStr,
        reply_to_message_id: msg?.data?.quote?.globalMsgId ? String(msg.data.quote.globalMsgId) : null,
        reply_to_bot: replyToBot,
        quoted_text: quotedText,
        quoted_sender_name: quotedSenderName,
        content: textContent,
        attachments,
        mentions,
        timestamp: new Date().toISOString(),
      };

      await fetch(`${BOT_CORE_URL}/events/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Service-Token': SERVICE_TOKEN,
        },
        body: JSON.stringify(normalized),
      });
    } catch (err: any) {
      console.error('[zalo-connector] forward message error:', err?.message ?? err);
    }
  });

  api.listener.on('undo', async (undo: any) => {
    try {
      const uidFrom = String(undo?.data?.uidFrom ?? '');
      if (!uidFrom || undo?.isSelf || (state.ownId !== null && uidFrom === state.ownId)) return;
      const candidateIds = [
        undo?.data?.content?.globalMsgId,
        undo?.data?.content?.cliMsgId,
        undo?.data?.realMsgId,
        undo?.data?.msgId,
        undo?.data?.cliMsgId,
      ]
        .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
        .map((v) => String(v));
      if (candidateIds.length === 0) return;

      await fetch(`${BOT_CORE_URL}/events/messages/retract`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Service-Token': SERVICE_TOKEN,
        },
        body: JSON.stringify({
          platform: 'zalo',
          account_id: ACCOUNT_ID,
          conversation_id: String(undo?.threadId ?? ''),
          sender_id: uidFrom,
          message_ids: candidateIds,
        }),
      });
    } catch (err: any) {
      console.error('[zalo-connector] forward undo error:', err?.message ?? err);
    }
  });

  api.listener.on('closed', async () => {
    if (liveApi !== api) return;
    state.connected = false;
    state.lastError = 'Zalo listener bị ngắt (khả năng mở trùng chat.zalo.me hoặc hết phiên)';
    console.warn('[zalo-connector] listener closed:', state.lastError);
    await reportConnection('web_conflict', state.lastError);
  });

  api.listener.on('error', async (err: any) => {
    console.error('[zalo-connector] listener error:', err?.message ?? err);
  });

  api.listener.start();
}

async function connectFromSavedSession(): Promise<boolean> {
  if (!fs.existsSync(SESSION_FILE)) return false;
  try {
    const raw = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
    if (!raw.cookie || !raw.imei || !raw.userAgent) {
      throw new Error('zalo_session.json thiếu cookie / imei / userAgent');
    }
    const zalo = new ZaloCtor({ selfListen: false, checkUpdate: false, logging: false });
    const api = await zalo.login({
      cookie: raw.cookie,
      imei: raw.imei,
      userAgent: raw.userAgent,
    });
    await attachLiveApi(api, 'saved_session');
    return true;
  } catch (err: any) {
    state.connected = false;
    state.lastError = err?.message ?? 'Không đăng nhập được bằng session đã lưu';
    await reportConnection('session_expired', state.lastError ?? '');
    return false;
  }
}

async function initOnStartup() {
  // If a real saved session already exists, connect live automatically!
  if (fs.existsSync(SESSION_FILE)) {
    const ok = await connectFromSavedSession();
    if (ok) return;
  }
  if (INITIAL_MOCK_MODE) {
    state.mockMode = true;
    state.connected = true;
    await reportConnection('connected', 'zalo-connector started in MOCK_MODE');
  } else {
    state.connected = false;
    state.lastError = 'Chưa có session Zalo — hãy quét QR hoặc nạp Cookie tại trang Kết Nối';
    await reportConnection('disconnected', state.lastError);
  }
}

const app = express();
app.use(express.json({ limit: '5mb' }));

app.get('/health', (_req, res) => {
  res.json({
    status: state.connected ? 'ok' : 'degraded',
    platform: 'zalo',
    account_id: ACCOUNT_ID,
    mock_mode: state.mockMode,
    live_connected: Boolean(liveApi && state.connected),
    own_id: state.ownId,
    display_name: state.displayName,
    has_saved_session: fs.existsSync(SESSION_FILE),
    last_error: state.lastError,
  });
});

app.get('/capabilities', requireServiceToken, (_req, res) => {
  res.json({
    platform: 'zalo',
    account_id: ACCOUNT_ID,
    mock_mode: state.mockMode,
    can_receive_group: state.connected,
    can_send_group: state.connected && CAPABILITIES.can_send_group,
    can_receive_dm: state.connected,
    can_send_dm: state.connected && CAPABILITIES.can_send_dm,
    can_mention: CAPABILITIES.can_mention,
    can_reply: true,
    daily_send_limit: DAILY_SEND_LIMIT,
    sent_today: state.sentToday,
  });
});

// --- LIVE AUTH ENDPOINTS (QR & Cookie) ---

app.post('/auth/qr/start', requireServiceToken, (_req, res) => {
  if (activeQrAbort) {
    try {
      activeQrAbort();
    } catch {
      // ignore
    }
    activeQrAbort = null;
  }

  state.qr = {
    status: 'generating',
    image: null,
    scannedName: null,
    error: null,
    updatedAt: new Date().toISOString(),
  };

  const zalo = new ZaloCtor({ selfListen: false, checkUpdate: false, logging: false });
  zalo
    .loginQR({}, (event: any) => {
      state.qr.updatedAt = new Date().toISOString();
      if (event.type === QR_EVENT.QRCodeGenerated) {
        activeQrAbort = () => event.actions?.abort?.();
        const img = event.data.image;
        state.qr.status = 'waiting_scan';
        state.qr.image = img.startsWith('data:') ? img : `data:image/png;base64,${img}`;
      } else if (event.type === QR_EVENT.QRCodeScanned) {
        state.qr.status = 'scanned';
        state.qr.scannedName = event.data.display_name ?? null;
        state.displayName = event.data.display_name ?? state.displayName;
      } else if (event.type === QR_EVENT.QRCodeExpired) {
        state.qr.status = 'expired';
      } else if (event.type === QR_EVENT.QRCodeDeclined) {
        state.qr.status = 'declined';
      } else if (event.type === QR_EVENT.GotLoginInfo) {
        saveSessionFile({
          cookie: event.data.cookie,
          imei: event.data.imei,
          userAgent: event.data.userAgent,
        });
      }
    })
    .then(async (api: any) => {
      activeQrAbort = null;
      await attachLiveApi(api, 'qr_login');
      state.qr.status = 'connected';
      state.qr.image = null;
      state.qr.updatedAt = new Date().toISOString();
    })
    .catch((err: any) => {
      activeQrAbort = null;
      state.qr.status = 'error';
      state.qr.error = err?.message ?? 'Đăng nhập QR thất bại';
      state.qr.updatedAt = new Date().toISOString();
    });

  res.json({ started: true, qr: state.qr });
});

app.get('/auth/qr/status', requireServiceToken, (_req, res) => {
  res.json({
    qr: state.qr,
    live_connected: Boolean(liveApi && state.connected),
    own_id: state.ownId,
    display_name: state.displayName,
    mock_mode: state.mockMode,
  });
});

app.post('/auth/cookie', requireServiceToken, async (req, res) => {
  try {
    const { cookie, imei, userAgent } = req.body ?? {};
    if (!cookie || !imei || !userAgent) {
      res.status(400).json({ detail: 'Cần đầy đủ cookie, imei và userAgent (lấy từ ZaloDataExtractor)' });
      return;
    }
    const parsedCookie = typeof cookie === 'string' ? JSON.parse(cookie) : cookie;
    saveSessionFile({ cookie: parsedCookie, imei: String(imei), userAgent: String(userAgent) });

    const zalo = new ZaloCtor({ selfListen: false, checkUpdate: false, logging: false });
    const api = await zalo.login({
      cookie: parsedCookie,
      imei: String(imei),
      userAgent: String(userAgent),
    });
    await attachLiveApi(api, 'cookie_login');
    res.json({ connected: true, own_id: state.ownId, mock_mode: false });
  } catch (err: any) {
    state.lastError = err?.message ?? 'Đăng nhập Cookie Zalo thất bại';
    res.status(400).json({ detail: state.lastError });
  }
});

app.post('/auth/logout', requireServiceToken, async (req, res) => {
  stopLiveApi();
  if (req.body?.delete_session && fs.existsSync(SESSION_FILE)) {
    fs.unlinkSync(SESSION_FILE);
  }
  state.ownId = null;
  state.displayName = null;
  state.mockMode = true;
  state.connected = true;
  state.qr.status = 'idle';
  state.qr.image = null;
  await reportConnection('disconnected', 'Logged out live Zalo session, reverted to mock');
  res.json({ logged_out: true, mock_mode: true });
});

// --- LIVE GROUP DISCOVERY ---
app.get('/groups', requireServiceToken, async (_req, res) => {
  if (!liveApi || !state.connected) {
    res.json({ live: false, groups: [] });
    return;
  }
  try {
    const all = await liveApi.getAllGroups();
    const ids = Object.keys(all?.gridVerMap ?? {});
    if (ids.length === 0) {
      res.json({ live: true, groups: [] });
      return;
    }
    const groups: Array<{ id: string; name: string; total_member: number }> = [];
    // Fetch in batches of 30
    for (let i = 0; i < Math.min(ids.length, 90); i += 30) {
      const batch = ids.slice(i, i + 30);
      const info = await liveApi.getGroupInfo(batch);
      const map = info?.gridInfoMap ?? {};
      for (const gid of batch) {
        const g: any = map[gid];
        groups.push({
          id: gid,
          name: g?.name ?? `Nhóm Zalo ${gid}`,
          total_member: Number(g?.totalMember ?? 0),
        });
      }
    }
    res.json({ live: true, groups });
  } catch (err: any) {
    res.status(500).json({ live: true, error: err?.message ?? 'Không lấy được danh sách nhóm Zalo', groups: [] });
  }
});

// --- SEND MESSAGE (LIVE + MOCK) ---
app.post('/messages/send', requireServiceToken, async (req, res) => {
  const { conversation_id, conversation_type, content, reply_to_message_id, mention_user_ids, mention_user_name, image_paths, image_urls, idempotency_key } = req.body ?? {};
  if (!conversation_id || !idempotency_key || !content) {
    res.status(400).json({ error: 'conversation_id, content, and idempotency_key are required' });
    return;
  }
  if (state.sentKeys.has(idempotency_key)) {
    res.json({ sent: true, deduped: true, idempotency_key });
    return;
  }
  if (conversation_type === 'dm' && !CAPABILITIES.can_send_dm) {
    res.status(403).json({ error: 'Zalo DM capability disabled' });
    return;
  }
  if (state.sentToday >= DAILY_SEND_LIMIT) {
    await reportConnection('rate_limited', 'Daily Zalo send limit reached');
    res.status(429).json({ error: 'Daily Zalo send limit reached' });
    return;
  }

  // Only invoke real Zalo send when liveApi is connected AND conversation_id is not a mock ID
  const isMockTarget = String(conversation_id).startsWith('zalo-group-');
  if (liveApi && !state.mockMode && !isMockTarget) {
    const tempFiles: string[] = [];
    try {
      const msgText = String(content);
      const threadType = conversation_type === 'group' ? THREAD_GROUP : THREAD_USER;
      const mentionList: Array<{ pos: number; uid: string; len: number }> = [];

      // 1. Native Zalo @All mention (uid: "-1", type: 1)
      const wantMentionAll =
        threadType === THREAD_GROUP &&
        ((Array.isArray(mention_user_ids) && mention_user_ids.includes('-1')) || msgText.includes('@All'));
      if (wantMentionAll) {
        let searchFrom = 0;
        while (true) {
          const idx = msgText.indexOf('@All', searchFrom);
          if (idx === -1) break;
          mentionList.push({ pos: idx, uid: '-1', len: 4 });
          searchFrom = idx + 4;
        }
      } else if (
        threadType === THREAD_GROUP &&
        Array.isArray(mention_user_ids) &&
        mention_user_ids.length > 0 &&
        mention_user_name
      ) {
        // 2. Native Zalo individual user mention (uid: student's Zalo UID, type: 0)
        const targetUid = String(mention_user_ids[0]);
        const tagText = `@${String(mention_user_name)}`;
        const idx = msgText.indexOf(tagText);
        if (targetUid && targetUid !== '-1' && idx !== -1) {
          mentionList.push({ pos: idx, uid: targetUid, len: tagText.length });
        }
      }

      // Native Zalo quote/reply to the exact student message (matching Messenger's reply behavior)
      const quoteData = reply_to_message_id ? recentMessages.get(String(reply_to_message_id)) : undefined;

      // Collect attached Q&A instruction images (local /data/qa_media files + optional remote URLs)
      const attachmentFiles: string[] = [];
      if (Array.isArray(image_paths)) {
        for (const p of image_paths) {
          if (typeof p === 'string' && fs.existsSync(p)) {
            attachmentFiles.push(p);
          }
        }
      }
      if (Array.isArray(image_urls)) {
        for (const u of image_urls) {
          if (typeof u !== 'string' || !u.startsWith('http')) continue;
          try {
            const resp = await fetch(u);
            if (resp.ok) {
              const buf = Buffer.from(await resp.arrayBuffer());
              const ext = u.toLowerCase().includes('.jpg') || u.toLowerCase().includes('.jpeg') ? 'jpg' : 'png';
              const tmpPath = `/tmp/zalo_qa_${Date.now()}_${Math.floor(Math.random() * 10000)}.${ext}`;
              fs.writeFileSync(tmpPath, buf);
              tempFiles.push(tmpPath);
              attachmentFiles.push(tmpPath);
            }
          } catch {
            // Non-fatal: still send text answer if remote image fails to fetch
          }
        }
      }

      const payload: any = { msg: msgText };
      if (mentionList.length > 0) payload.mentions = mentionList;
      if (quoteData) payload.quote = quoteData;
      if (attachmentFiles.length > 0) payload.attachments = attachmentFiles;

      const result = await liveApi.sendMessage(payload, String(conversation_id), threadType);
      rememberBotSentId(result?.message?.msgId);
      state.sentKeys.add(idempotency_key);
      state.sentToday += 1;
      res.json({
        sent: true,
        mock_mode: false,
        platform: 'zalo',
        conversation_id,
        quoted: Boolean(quoteData),
        mentions_sent: mentionList.length,
        images_sent: attachmentFiles.length,
        msg_id: result?.message?.msgId ?? null,
        sent_today: state.sentToday,
      });
      return;
    } catch (err: any) {
      res.status(502).json({ sent: false, error: err?.message ?? 'Lỗi gửi tin nhắn Zalo thật' });
      return;
    } finally {
      for (const tf of tempFiles) {
        try { fs.unlinkSync(tf); } catch { /* ignore */ }
      }
    }
  }

  state.sentKeys.add(idempotency_key);
  state.sentToday += 1;
  res.json({
    sent: true,
    mock_mode: true,
    platform: 'zalo',
    conversation_id,
    sent_today: state.sentToday,
  });
});

app.post('/mock/inbound', requireServiceToken, async (req, res) => {
  const body = req.body ?? {};
  const content = String(body.content ?? '');
  const normalized = {
    schema_version: '1.0',
    platform: 'zalo',
    account_id: ACCOUNT_ID,
    conversation_id: String(body.conversation_id ?? 'zalo-group-autocad-apa'),
    conversation_type: body.conversation_type === 'dm' ? 'dm' : 'group',
    sender_id: String(body.sender_id ?? 'zalo-hv-001'),
    sender_name: body.sender_name ?? 'Hoc Vien Zalo Test',
    is_self: false,
    message_id: String(body.message_id ?? `mock-${Date.now()}`),
    reply_to_message_id: null,
    reply_to_bot: Boolean(body.reply_to_bot),
    content,
    attachments: [],
    mentions: content.toLowerCase().includes('@apa.ai') ? ['@APA.ai'] : [],
    timestamp: new Date().toISOString(),
  };

  try {
    const resp = await fetch(`${BOT_CORE_URL}/events/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Service-Token': SERVICE_TOKEN,
      },
      body: JSON.stringify(normalized),
    });
    const text = await resp.text();
    let data: unknown = text;
    try {
      data = JSON.parse(text);
    } catch {
      // keep raw text
    }
    res.status(resp.ok ? 200 : resp.status).json({ forwarded: resp.ok, bot_core_response: data });
  } catch (err: any) {
    res.status(502).json({ forwarded: false, error: err?.message ?? 'bot-core unreachable' });
  }
});

app.listen(PORT, async () => {
  console.log(`[zalo-connector] listening on :${PORT} (initial_mock=${INITIAL_MOCK_MODE})`);
  await initOnStartup();
});
