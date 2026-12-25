'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';

type Platform = 'zalo' | 'facebook';
type DeviceMode = 'desktop' | 'mobile';

type ChatRoom = {
  id: string;
  platform: Platform;
  name: string;
  members: number;
  avatarBg: string;
  avatarText: string;
  subtitle: string;
  isInternal?: boolean;
};

type ChatMessage = {
  id: string;
  direction: 'inbound' | 'outbound';
  sender_id: string;
  sender_name: string;
  content: string;
  timestamp: string | null;
  ai_meta?: {
    validation_status: string;
    match_score: number | null;
    threshold: number;
    understood_question: string;
    handoff_reason: string;
    model: string;
    latency_ms: number;
  } | null;
};

const ROOMS: ChatRoom[] = [
  {
    id: 'zalo-group-autocad-apa',
    platform: 'zalo',
    name: 'AUTOCAD APA - HỖ TRỢ',
    members: 186,
    avatarBg: '#0068FF',
    avatarText: 'CAD',
    subtitle: 'Nhóm Zalo bộ môn AutoCAD',
  },
  {
    id: 'zalo-group-photoshop-apa',
    platform: 'zalo',
    name: 'PHOTOSHOP APA - HỖ TRỢ',
    members: 242,
    avatarBg: '#0284c7',
    avatarText: 'PTS',
    subtitle: 'Nhóm Zalo bộ môn Photoshop',
  },
  {
    id: 'zalo-group-plugin-apa',
    platform: 'zalo',
    name: 'APA - Group hỗ trợ Plugin',
    members: 315,
    avatarBg: '#0f766e',
    avatarText: 'PLG',
    subtitle: 'Hỗ trợ Plugin APA & Add-on Blender',
  },
  {
    id: 'zalo-group-internal-ctv',
    platform: 'zalo',
    name: '🔔 [NỘI BỘ] Đội ngũ CTV & GV APA',
    members: 18,
    avatarBg: '#dc2626',
    avatarText: 'CTV',
    subtitle: 'Nhóm nội bộ nhận ping khi Bot không trả lời được',
    isInternal: true,
  },
  {
    id: 'fb-group-photoshop-k125',
    platform: 'facebook',
    name: 'PHOTOSHOP K125 - APA',
    members: 34,
    avatarBg: '#0084FF',
    avatarText: 'K125',
    subtitle: 'Nhóm Messenger lớp đang học',
  },
  {
    id: 'fb-group-autocad-k98',
    platform: 'facebook',
    name: 'AUTOCAD K98 - APA',
    members: 29,
    avatarBg: '#7c3aed',
    avatarText: 'K98',
    subtitle: 'Nhóm Messenger lớp đang học',
  },
  {
    id: 'fb-group-internal-ctv',
    platform: 'facebook',
    name: '🔔 [NỘI BỘ] Đội ngũ CTV & GV APA',
    members: 18,
    avatarBg: '#dc2626',
    avatarText: 'CTV',
    subtitle: 'Nhóm nội bộ nhận ping khi Bot không trả lời được',
    isInternal: true,
  },
];

const SENDERS = [
  { id: 'hv-minh-anh', name: 'Minh Anh (HV)' },
  { id: 'hv-tuan-kiet', name: 'Tuấn Kiệt (HV)' },
  { id: 'hv-lan-phuong', name: 'Lan Phương (HV)' },
];

function formatTime(iso: string | null): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export default function SimulatorPage() {
  const [platform, setPlatform] = useState<Platform>('zalo');
  const [device, setDevice] = useState<DeviceMode>('desktop');
  const [roomId, setRoomId] = useState<string>('zalo-group-autocad-apa');
  const [senderIdx, setSenderIdx] = useState<number>(0);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [internalCount, setInternalCount] = useState<number>(0);
  const [seenInternalCount, setSeenInternalCount] = useState<number>(0);
  const [latestAi, setLatestAi] = useState<any>(null);
  const [draft, setDraft] = useState<string>('');
  const [botTyping, setBotTyping] = useState<boolean>(false);
  const [lastTriggerStatus, setLastTriggerStatus] = useState<string>('');
  const [showMentionHint, setShowMentionHint] = useState<boolean>(false);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const prevMsgCountRef = useRef<number>(0);
  const prevInternalCountRef = useRef<number>(0);

  const platformRooms = ROOMS.filter((r) => r.platform === platform);
  const currentRoom = ROOMS.find((r) => r.id === roomId) ?? platformRooms[0];
  const currentSender = SENDERS[senderIdx];
  const internalGroupId = platform === 'facebook' ? 'fb-group-internal-ctv' : 'zalo-group-internal-ctv';
  const unreadInternal = Math.max(0, internalCount - seenInternalCount);

  const fetchMessages = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/chat?platform=${encodeURIComponent(platform)}&conversation_id=${encodeURIComponent(currentRoom.id)}`,
        { cache: 'no-store' }
      );
      const data = await res.json();
      const list: ChatMessage[] = Array.isArray(data?.messages) ? data.messages : [];
      const nextInternal = Number(data?.internal_count ?? 0);

      setMessages(list);
      setInternalCount(nextInternal);
      if (currentRoom.isInternal) {
        setSeenInternalCount(nextInternal);
      }
      if (data?.latest_ai) {
        setLatestAi(data.latest_ai);
      }

      const lastMsg = list[list.length - 1];
      if (lastMsg && lastMsg.direction === 'outbound' && list.length > prevMsgCountRef.current) {
        setBotTyping(false);
      }
      if (nextInternal > prevInternalCountRef.current) {
        setBotTyping(false);
        if (!currentRoom.isInternal) {
          setLastTriggerStatus('🔕 Bot không đủ độ khớp → im lặng trong nhóm học viên và đã ping vào Group Nội Bộ!');
        }
      }
      prevMsgCountRef.current = list.length;
      prevInternalCountRef.current = nextInternal;
    } catch {
      // ignore transient poll errors
    }
  }, [platform, currentRoom.id, currentRoom.isInternal]);

  useEffect(() => {
    fetchMessages();
    const timer = setInterval(fetchMessages, 2000);
    return () => clearInterval(timer);
  }, [fetchMessages]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, botTyping]);

  function handleSwitchPlatform(next: Platform) {
    setPlatform(next);
    const firstRoom = ROOMS.find((r) => r.platform === next)!;
    setRoomId(firstRoom.id);
    setBotTyping(false);
    setLastTriggerStatus('');
    setSeenInternalCount(0);
    prevInternalCountRef.current = 0;
  }

  async function sendOneText(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    setDraft('');
    setShowMentionHint(false);

    // Optimistic bubble
    const tempId = `tmp-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      {
        id: tempId,
        direction: 'inbound',
        sender_id: currentSender.id,
        sender_name: currentSender.name,
        content: trimmed,
        timestamp: new Date().toISOString(),
      },
    ]);

    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        platform,
        conversation_id: currentRoom.id,
        sender_id: currentSender.id,
        sender_name: currentSender.name,
        content: trimmed,
      }),
    });
    const json = await res.json();
    const accepted = json?.bot_core_response?.accepted;
    const reason = json?.bot_core_response?.reason;
    if (accepted) {
      setBotTyping(true);
      setLastTriggerStatus('Bot đã nhận trigger → đang gom tin nhắn rời rạc (5s) & chấm độ khớp Q&A...');
      setTimeout(() => setBotTyping(false), 18000);
    } else if (reason === 'no_valid_trigger') {
      setLastTriggerStatus('Tin nhắn thường (không gọi @APA.ai) → Bot giữ im lặng đúng quy tắc.');
    }
    setTimeout(fetchMessages, 600);
  }

  async function sendFragmentedDemo() {
    const lines = [
      '@APA.ai tôi làm như này có đúng không',
      'Làm màu này được không',
      'Làm hình này có to quá không',
    ];
    for (let i = 0; i < lines.length; i++) {
      await sendOneText(lines[i]);
      if (i < lines.length - 1) await new Promise((r) => setTimeout(r, 900));
    }
  }

  async function handleClearRoom() {
    await fetch(
      `/api/chat?platform=${encodeURIComponent(platform)}&conversation_id=${encodeURIComponent(currentRoom.id)}`,
      { method: 'DELETE' }
    );
    setMessages([]);
    setBotTyping(false);
    setLastTriggerStatus('Đã xóa sạch lịch sử chat của nhóm này.');
  }

  function handleDraftChange(val: string) {
    setDraft(val);
    setShowMentionHint(val.endsWith('@') || val.toLowerCase().endsWith('@apa'));
  }

  function insertMention() {
    const cleaned = draft.replace(/@(apa)?$/i, '');
    setDraft(`${cleaned}@APA.ai `);
    setShowMentionHint(false);
  }

  const isZalo = platform === 'zalo';

  // Shared chat message feed rendered inside both Desktop & Mobile views
  const renderChatFeed = (compact: boolean) => (
    <div
      style={{
        flex: 1,
        overflowY: 'auto',
        padding: compact ? '12px 10px' : '16px 20px',
        background: isZalo ? '#E2E9F1' : '#FFFFFF',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      {messages.length === 0 && (
        <div
          style={{
            margin: 'auto',
            textAlign: 'center',
            color: '#64748b',
            fontSize: 13,
            maxWidth: 280,
            background: 'rgba(255,255,255,0.8)',
            padding: '14px 16px',
            borderRadius: 12,
          }}
        >
          <div style={{ fontWeight: 700, color: '#0f2942', marginBottom: 4 }}>{currentRoom.name}</div>
          <div>
            Gõ tin nhắn bình thường (Bot sẽ im lặng) hoặc gõ <strong>@APA.ai</strong> kèm câu hỏi rồi bấm <strong>Enter</strong> để test trực tiếp!
          </div>
        </div>
      )}

      {messages.map((m) => {
        const isMe = m.direction === 'inbound' && m.sender_id === currentSender.id;
        const isBot = m.direction === 'outbound';
        return (
          <div
            key={m.id}
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: isMe ? 'flex-end' : 'flex-start',
            }}
          >
            {!isMe && (
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  color: isBot ? (isZalo ? '#0068FF' : '#6d28d9') : '#475569',
                  marginBottom: 3,
                  marginLeft: 36,
                }}
              >
                {isBot ? '🤖 APA.ai (Trợ lý AI)' : m.sender_name}
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, maxWidth: compact ? '88%' : '76%' }}>
              {!isMe && (
                <div
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: '50%',
                    flexShrink: 0,
                    background: isBot ? (isZalo ? '#0068FF' : 'linear-gradient(135deg,#0084FF,#9333EA)') : '#64748b',
                    color: '#fff',
                    fontSize: 11,
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {isBot ? 'AI' : m.sender_name.slice(0, 2).toUpperCase()}
                </div>
              )}

              <div
                style={{
                  padding: compact ? '8px 11px' : '10px 14px',
                  borderRadius: isZalo
                    ? isMe
                      ? '10px 10px 2px 10px'
                      : '10px 10px 10px 2px'
                    : isMe
                      ? '18px 18px 4px 18px'
                      : '18px 18px 18px 4px',
                  background: isMe
                    ? isZalo
                      ? '#E5EFFF'
                      : '#0084FF'
                    : isZalo
                      ? '#FFFFFF'
                      : '#F0F2F5',
                  color: isMe && !isZalo ? '#FFFFFF' : '#0f172a',
                  border: isZalo ? '1px solid rgba(15,23,42,0.06)' : 'none',
                  boxShadow: isZalo ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
                  fontSize: compact ? 13 : 14,
                  lineHeight: 1.45,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                {m.content}

                <div
                  style={{
                    fontSize: 10,
                    marginTop: 4,
                    opacity: 0.65,
                    textAlign: isMe ? 'right' : 'left',
                  }}
                >
                  {formatTime(m.timestamp)} {isMe && isZalo ? '• Đã nhận' : ''}
                </div>
              </div>
            </div>
          </div>
        );
      })}

      {botTyping && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div
            style={{
              width: 28,
              height: 28,
              borderRadius: '50%',
              background: isZalo ? '#0068FF' : '#0084FF',
              color: '#fff',
              fontSize: 11,
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            AI
          </div>
          <div
            style={{
              background: isZalo ? '#FFFFFF' : '#F0F2F5',
              padding: '8px 12px',
              borderRadius: 14,
              fontSize: 12,
              color: '#475569',
              fontStyle: 'italic',
            }}
          >
            APA.ai đang gom tin &amp; soạn câu trả lời...
          </div>
        </div>
      )}
      <div ref={chatEndRef} />
    </div>
  );

  // Shared Composer bar
  const renderComposer = (compact: boolean) => (
    <div
      style={{
        position: 'relative',
        background: '#FFFFFF',
        borderTop: '1px solid #e2e8f0',
        padding: compact ? '8px 8px 10px' : '10px 14px',
      }}
    >
      {showMentionHint && (
        <button
          type="button"
          onClick={insertMention}
          style={{
            position: 'absolute',
            bottom: '100%',
            left: 12,
            marginBottom: 6,
            background: '#ffffff',
            border: '1px solid #cbd5e1',
            borderRadius: 8,
            padding: '8px 12px',
            boxShadow: '0 6px 20px rgba(0,0,0,0.12)',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 13,
            color: '#0f172a',
          }}
        >
          <span style={{ background: '#0068FF', color: '#fff', borderRadius: '50%', width: 22, height: 22, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 700 }}>
            AI
          </span>
          <strong>@APA.ai</strong> <span style={{ color: '#64748b' }}>Trợ lý học thuật APA</span>
        </button>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <button
          type="button"
          onClick={insertMention}
          title="Chèn tag @APA.ai"
          style={{
            padding: compact ? '6px 8px' : '7px 10px',
            borderRadius: 99,
            border: '1px solid #bfdbfe',
            background: '#eff6ff',
            color: '#1d4ed8',
            fontWeight: 700,
            fontSize: 12,
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          @APA.ai
        </button>
        <input
          value={draft}
          onChange={(e) => handleDraftChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              sendOneText(draft);
            }
          }}
          placeholder={isZalo ? `Nhập tin nhắn tới ${currentRoom.name}...` : 'Aa'}
          style={{
            flex: 1,
            border: isZalo ? '1px solid #e2e8f0' : 'none',
            background: isZalo ? '#ffffff' : '#F0F2F5',
            borderRadius: isZalo ? 8 : 20,
            padding: compact ? '8px 10px' : '9px 14px',
            fontSize: compact ? 13 : 14,
            outline: 'none',
            color: '#0f172a',
          }}
        />
        <button
          type="button"
          onClick={() => sendOneText(draft)}
          style={{
            padding: compact ? '8px 12px' : '9px 16px',
            borderRadius: isZalo ? 8 : 20,
            border: 'none',
            background: isZalo ? '#0068FF' : '#0084FF',
            color: '#ffffff',
            fontWeight: 700,
            fontSize: 13,
            cursor: 'pointer',
            flexShrink: 0,
          }}
        >
          Gửi
        </button>
      </div>
    </div>
  );

  // Side Inspector Panel (Quick Demo Triggers + Live AI Brain Trace)
  const renderInspector = () => (
    <aside
      style={{
        width: 310,
        flexShrink: 0,
        background: '#ffffff',
        border: '1px solid #e2e8f0',
        borderRadius: 12,
        padding: 16,
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        alignSelf: 'flex-start',
      }}
    >
      <div>
        <div style={{ fontSize: 12, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
          Bấm gửi thử nhanh (Demo)
        </div>
        <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
          <button
            type="button"
            onClick={() => sendOneText('Chào mọi người, hôm nay lớp mình học bài mấy nhỉ?')}
            style={demoBtn}
          >
            1. Tin thường không gọi bot (Bot phải im lặng)
          </button>
          <button
            type="button"
            onClick={() =>
              sendOneText(
                '@APA.ai chào bot, em xuất ảnh trên Photoshop gửi lên nhóm FB bị nhạt và lệch màu hơn trên màn hình, chỉnh ở đâu ạ?'
              )
            }
            style={demoBtn}
          >
            2. Đoạn dài hỏi lỗi màu PTS (Khớp ≥ 80% → Trả lời)
          </button>
          <button type="button" onClick={sendFragmentedDemo} style={demoBtn}>
            3. Bắn 3 tin rời rạc nhận xét bài (Gom 3 tin → Chuyển CTV)
          </button>
          <button
            type="button"
            onClick={() => sendOneText('@APA.ai cho em hỏi học phí khóa sau bao nhiêu ạ?')}
            style={demoBtn}
          >
            4. Hỏi học phí trong nhóm (Chặn nhạy cảm)
          </button>
        </div>
      </div>

      {lastTriggerStatus && (
        <div style={{ padding: 10, borderRadius: 8, background: '#eff6ff', color: '#1e40af', fontSize: 12 }}>
          <div>{lastTriggerStatus}</div>
          {unreadInternal > 0 && !currentRoom.isInternal && (
            <button
              type="button"
              onClick={() => {
                setRoomId(internalGroupId);
                setSeenInternalCount(internalCount);
              }}
              style={{
                marginTop: 8,
                padding: '6px 10px',
                borderRadius: 6,
                border: 'none',
                background: '#dc2626',
                color: '#ffffff',
                fontWeight: 700,
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              🔔 Mở Group Nội Bộ xem ping ({unreadInternal} mới)
            </button>
          )}
        </div>
      )}

      <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 12 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: 8 }}>
          Phân tích AI câu trả lời gần nhất
        </div>
        {latestAi ? (
          <div style={{ fontSize: 13, display: 'grid', gap: 6, color: '#1e293b' }}>
            <div>
              <strong>Trạng thái:</strong>{' '}
              <span
                style={{
                  fontWeight: 700,
                  color: latestAi.validation_status === 'grounded' ? '#15803d' : '#b45309',
                }}
              >
                {latestAi.validation_status === 'grounded'
                  ? 'TỰ TRẢ LỜI TRONG NHÓM'
                  : 'IM LẶNG → PING GROUP NỘI BỘ'}
              </span>
            </div>
            <div>
              <strong>Độ khớp:</strong> {latestAi.match_score ?? 0}% (ngưỡng {latestAi.threshold ?? 80}%)
            </div>
            {latestAi.understood_question && (
              <div>
                <strong>Bot hiểu câu hỏi là:</strong> {latestAi.understood_question}
              </div>
            )}
            {latestAi.handoff_reason && (
              <div style={{ color: '#9a3412', fontSize: 12 }}>
                <strong>Lý do ping nội bộ:</strong> {latestAi.handoff_reason}
              </div>
            )}
            <div style={{ fontSize: 11, color: '#64748b' }}>
              Model: {latestAi.model} • {latestAi.latency_ms}ms
            </div>
          </div>
        ) : (
          <div style={{ fontSize: 12, color: '#64748b' }}>
            Hãy nhắn một câu có <code>@APA.ai</code> trong khung chat để xem Bot phân tích tại đây.
          </div>
        )}
      </div>
    </aside>
  );

  return (
    <div style={{ minHeight: '100vh', background: '#f1f5f9', padding: '16px 20px' }}>
      {/* Top Simulator Toolbar */}
      <div
        style={{
          maxWidth: 1360,
          margin: '0 auto 16px',
          background: '#0f2942',
          color: '#ffffff',
          borderRadius: 12,
          padding: '12px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Link
            href="/"
            style={{
              color: '#e2e8f0',
              textDecoration: 'none',
              fontSize: 13,
              fontWeight: 600,
              padding: '6px 10px',
              borderRadius: 6,
              background: 'rgba(255,255,255,0.12)',
            }}
          >
            ← Quản trị Q&amp;A
          </Link>
          <Link
            href="/channels"
            style={{
              color: '#ffffff',
              textDecoration: 'none',
              fontSize: 13,
              fontWeight: 700,
              padding: '6px 10px',
              borderRadius: 6,
              background: '#dc2626',
            }}
          >
            🔌 Kết nối FB &amp; Zalo thật
          </Link>
          <strong style={{ fontSize: 16 }}>Giả Lập Trực Tiếp Messenger &amp; Zalo — APA.AI</strong>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {/* Platform switcher */}
          <div style={{ display: 'flex', background: 'rgba(255,255,255,0.12)', borderRadius: 8, padding: 3 }}>
            <button
              type="button"
              onClick={() => handleSwitchPlatform('zalo')}
              style={platform === 'zalo' ? activeToolBtn('#0068FF') : toolBtn}
            >
              Zalo
            </button>
            <button
              type="button"
              onClick={() => handleSwitchPlatform('facebook')}
              style={platform === 'facebook' ? activeToolBtn('#0084FF') : toolBtn}
            >
              Messenger
            </button>
          </div>

          {/* Device switcher */}
          <div style={{ display: 'flex', background: 'rgba(255,255,255,0.12)', borderRadius: 8, padding: 3 }}>
            <button
              type="button"
              onClick={() => setDevice('desktop')}
              style={device === 'desktop' ? activeToolBtn('#0f766e') : toolBtn}
            >
              💻 Máy tính
            </button>
            <button
              type="button"
              onClick={() => setDevice('mobile')}
              style={device === 'mobile' ? activeToolBtn('#0f766e') : toolBtn}
            >
              📱 Điện thoại
            </button>
          </div>

          {/* Role switcher */}
          <select
            value={senderIdx}
            onChange={(e) => setSenderIdx(Number(e.target.value))}
            style={{
              padding: '6px 10px',
              borderRadius: 6,
              border: 'none',
              fontSize: 13,
              background: '#ffffff',
              color: '#0f172a',
              fontWeight: 600,
            }}
          >
            {SENDERS.map((s, idx) => (
              <option key={s.id} value={idx}>
                Đang nhắn: {s.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleClearRoom}
            style={{
              padding: '7px 12px',
              borderRadius: 6,
              border: '1px solid rgba(255,255,255,0.3)',
              background: 'transparent',
              color: '#fecaca',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Xóa chat nhóm này
          </button>
        </div>
      </div>

      {/* Main Viewport Area */}
      <div
        style={{
          maxWidth: 1360,
          margin: '0 auto',
          display: 'flex',
          gap: 18,
          alignItems: 'flex-start',
          justifyContent: device === 'mobile' ? 'center' : 'stretch',
          flexWrap: 'wrap',
        }}
      >
        {device === 'desktop' ? (
          /* ================= DESKTOP VIEW (Zalo PC / Messenger Web) ================= */
          <div
            style={{
              flex: 1,
              minWidth: 680,
              height: 680,
              background: '#ffffff',
              borderRadius: 12,
              overflow: 'hidden',
              border: '1px solid #cbd5e1',
              boxShadow: '0 10px 30px rgba(15, 23, 42, 0.1)',
              display: 'flex',
            }}
          >
            {/* Zalo PC Blue Left Icon Rail */}
            {isZalo && (
              <div
                style={{
                  width: 58,
                  background: '#0068FF',
                  color: '#ffffff',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  paddingTop: 16,
                  gap: 18,
                  flexShrink: 0,
                }}
              >
                <div
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: '50%',
                    background: '#ffffff',
                    color: '#0068FF',
                    fontWeight: 800,
                    fontSize: 13,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  APA
                </div>
                <span title="Tin nhắn" style={{ fontSize: 20, opacity: 1 }}>💬</span>
                <span title="Danh bạ" style={{ fontSize: 19, opacity: 0.7 }}>👥</span>
                <span title="Cloud" style={{ fontSize: 19, opacity: 0.7 }}>☁️</span>
                <span title="Cài đặt" style={{ fontSize: 19, opacity: 0.7, marginTop: 'auto', marginBottom: 16 }}>⚙️</span>
              </div>
            )}

            {/* Left Conversation List Sidebar */}
            <div
              style={{
                width: 265,
                borderRight: '1px solid #e2e8f0',
                display: 'flex',
                flexDirection: 'column',
                background: '#ffffff',
                flexShrink: 0,
              }}
            >
              <div style={{ padding: '14px 14px 10px', borderBottom: '1px solid #f1f5f9' }}>
                <div style={{ fontWeight: 800, fontSize: 17, color: isZalo ? '#0068FF' : '#0f172a', marginBottom: 8 }}>
                  {isZalo ? 'Zalo PC — Nhóm APA' : 'Đoạn chat Messenger'}
                </div>
                <div
                  style={{
                    background: '#f1f5f9',
                    borderRadius: 18,
                    padding: '6px 12px',
                    fontSize: 12,
                    color: '#64748b',
                  }}
                >
                  🔍 Tìm kiếm nhóm lớp...
                </div>
              </div>

              <div style={{ flex: 1, overflowY: 'auto', padding: 6 }}>
                {platformRooms.map((r) => {
                  const active = r.id === currentRoom.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setRoomId(r.id);
                        setBotTyping(false);
                      }}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        border: 'none',
                        borderRadius: 8,
                        padding: '10px 10px',
                        marginBottom: 4,
                        background: active ? (isZalo ? '#E5EFFF' : '#EAF3FF') : 'transparent',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                      }}
                    >
                      <div
                        style={{
                          width: 40,
                          height: 40,
                          borderRadius: '50%',
                          background: r.avatarBg,
                          color: '#fff',
                          fontWeight: 700,
                          fontSize: 12,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        {r.avatarText}
                      </div>
                      <div style={{ overflow: 'hidden', flex: 1 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                          <span style={{ fontWeight: 700, fontSize: 13, color: r.isInternal ? '#b91c1c' : '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {r.name}
                          </span>
                          {r.isInternal && unreadInternal > 0 && (
                            <span
                              style={{
                                background: '#dc2626',
                                color: '#ffffff',
                                borderRadius: 99,
                                fontSize: 11,
                                fontWeight: 700,
                                padding: '1px 7px',
                                flexShrink: 0,
                              }}
                            >
                              {unreadInternal}
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                          {r.isInternal ? 'Nhận ping khi Bot chạy ngầm' : `${r.members} thành viên • Có @APA.ai`}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Main Desktop Chat Column */}
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
              {/* Desktop Chat Header */}
              <div
                style={{
                  height: 60,
                  borderBottom: '1px solid #e2e8f0',
                  padding: '0 16px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  background: '#ffffff',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: '50%',
                      background: currentRoom.avatarBg,
                      color: '#fff',
                      fontWeight: 700,
                      fontSize: 12,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {currentRoom.avatarText}
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15, color: '#0f172a' }}>{currentRoom.name}</div>
                    <div style={{ fontSize: 12, color: '#16a34a' }}>
                      ● {currentRoom.members} thành viên • Trợ lý @APA.ai đang trực
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 14, fontSize: 18, color: isZalo ? '#475569' : '#0084FF' }}>
                  <span>📞</span>
                  <span>📹</span>
                  <span>ℹ️</span>
                </div>
              </div>

              {renderChatFeed(false)}
              {renderComposer(false)}
            </div>
          </div>
        ) : (
          /* ================= MOBILE VIEW (Smartphone Frame) ================= */
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
            {/* Quick group selector above phone */}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
              {platformRooms.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setRoomId(r.id);
                    setBotTyping(false);
                  }}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 99,
                    border: r.isInternal ? '1px solid #fca5a5' : '1px solid #cbd5e1',
                    background: r.id === currentRoom.id ? (r.isInternal ? '#dc2626' : isZalo ? '#0068FF' : '#0084FF') : '#ffffff',
                    color: r.id === currentRoom.id ? '#ffffff' : r.isInternal ? '#b91c1c' : '#0f172a',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {r.name} {r.isInternal && unreadInternal > 0 ? `(${unreadInternal})` : ''}
                </button>
              ))}
            </div>

            {/* Phone Bezel */}
            <div
              style={{
                width: 392,
                height: 750,
                borderRadius: 44,
                background: '#0f172a',
                padding: 11,
                boxShadow: '0 22px 50px rgba(15, 23, 42, 0.35)',
                display: 'flex',
              }}
            >
              <div
                style={{
                  flex: 1,
                  borderRadius: 34,
                  overflow: 'hidden',
                  background: '#ffffff',
                  display: 'flex',
                  flexDirection: 'column',
                }}
              >
                {/* Mobile Status Bar + Dynamic Island */}
                <div
                  style={{
                    background: isZalo ? '#0068FF' : '#ffffff',
                    color: isZalo ? '#ffffff' : '#0f172a',
                    padding: '10px 18px 6px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: 12,
                    fontWeight: 700,
                  }}
                >
                  <span>14:05</span>
                  <div style={{ width: 92, height: 22, borderRadius: 99, background: '#0f172a' }} />
                  <span>5G 100%</span>
                </div>

                {/* Mobile App Header */}
                <div
                  style={{
                    background: isZalo ? '#0068FF' : '#ffffff',
                    color: isZalo ? '#ffffff' : '#0f172a',
                    padding: '8px 14px 10px',
                    borderBottom: isZalo ? 'none' : '1px solid #e2e8f0',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, overflow: 'hidden' }}>
                    <span style={{ fontSize: 18, color: isZalo ? '#ffffff' : '#0084FF', fontWeight: 700 }}>‹</span>
                    <div
                      style={{
                        width: 32,
                        height: 32,
                        borderRadius: '50%',
                        background: isZalo ? 'rgba(255,255,255,0.22)' : currentRoom.avatarBg,
                        color: '#ffffff',
                        fontSize: 10,
                        fontWeight: 700,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      {currentRoom.avatarText}
                    </div>
                    <div style={{ overflow: 'hidden' }}>
                      <div style={{ fontWeight: 700, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {currentRoom.name}
                      </div>
                      <div style={{ fontSize: 11, opacity: 0.85 }}>{currentRoom.members} thành viên</div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 10, fontSize: 16 }}>
                    <span>📞</span>
                    <span>☰</span>
                  </div>
                </div>

                {renderChatFeed(true)}
                {renderComposer(true)}

                {/* iPhone Home Indicator */}
                <div style={{ background: '#ffffff', padding: '6px 0 8px', display: 'flex', justifyContent: 'center' }}>
                  <div style={{ width: 120, height: 4, borderRadius: 99, background: '#cbd5e1' }} />
                </div>
              </div>
            </div>
          </div>
        )}

        {renderInspector()}
      </div>
    </div>
  );
}

const toolBtn: React.CSSProperties = {
  padding: '6px 12px',
  borderRadius: 6,
  border: 'none',
  background: 'transparent',
  color: '#e2e8f0',
  fontWeight: 600,
  fontSize: 13,
  cursor: 'pointer',
};

function activeToolBtn(bg: string): React.CSSProperties {
  return {
    ...toolBtn,
    background: bg,
    color: '#ffffff',
  };
}

const demoBtn: React.CSSProperties = {
  textAlign: 'left',
  padding: '8px 10px',
  borderRadius: 8,
  border: '1px solid #cbd5e1',
  background: '#f8fafc',
  color: '#0f172a',
  fontSize: 12,
  cursor: 'pointer',
  lineHeight: 1.35,
};
