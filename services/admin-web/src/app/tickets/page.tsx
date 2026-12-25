'use client';

import { useCallback, useEffect, useState } from 'react';

type AIRespItem = {
  response_id: string;
  intent: string;
  validation_status: string;
  model: string;
  latency_ms: number;
  match_score: number | null;
  threshold: number;
  understood_question: string;
  sub_questions: string[];
  handoff_reason: string;
  topic_relation?: string;
  selected_history_turns?: number[];
  topic_gate_reason?: string;
  answer: string;
  created_at: string;
};

type TicketItem = {
  ticket_id: string;
  class_id: string | null;
  assignee_id: string | null;
  severity: string;
  state: string;
  summary: string;
  created_at: string;
};

function formatTicketLines(rawSummary: string): Array<{ label?: string; text: string }> {
  // Strip legacy "[Khớp 55% < 80%]" or "[intent]" prefixes
  const cleaned = (rawSummary || '')
    .replace(/^\s*\[Khớp\s+\d+%\s*<\s*\d+%\]\s*/i, '')
    .replace(/^\s*\[(?:privacy|shared_link|attachment_media|policy_restricted|complaint|qa_feedback[^\]]*)\]\s*/i, '')
    .trim();

  const rawParts = cleaned
    .split(/\s*\|\s*|\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  return rawParts.map((part) => {
    const m = part.match(/^(Câu hỏi hiểu được|Câu hỏi|Lý do chuyển|Lý do|Nội dung)\s*:\s*(.*)$/i);
    if (m) {
      const normalizedLabel = m[1].toLowerCase().startsWith('câu hỏi') ? 'Câu hỏi' : m[1].toLowerCase().startsWith('lý do') ? 'Lý do' : m[1];
      return { label: normalizedLabel, text: m[2].trim() };
    }
    return { text: part };
  });
}

export default function TicketsAndLogsPage() {
  const [tab, setTab] = useState<'tickets' | 'logs'>('tickets');
  const [ticketFilter, setTicketFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [responses, setResponses] = useState<AIRespItem[]>([]);
  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/sandbox', { cache: 'no-store' });
      const json = await res.json();
      setResponses(Array.isArray(json.responses) ? json.responses : []);
      setTickets(Array.isArray(json.tickets) ? json.tickets : []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [load]);

  async function resolveTicket(id: string) {
    await fetch('/api/sandbox', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resolve_ticket', ticket_id: id }),
    });
    setNotice(`Đã đóng phiếu #${id.slice(0, 8)} và mở khóa AI.`);
    await load();
  }

  async function unlockAll() {
    await fetch('/api/sandbox', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'unlock' }),
    });
    setNotice('Đã mở khóa AI cho toàn bộ phiên hội thoại.');
    await load();
  }

  const filteredTickets = tickets.filter((t) => {
    if (ticketFilter === 'open') return t.state !== 'resolved';
    if (ticketFilter === 'resolved') return t.state === 'resolved';
    return true;
  });

  return (
    <main style={{ maxWidth: 1180, margin: '0 auto', padding: '24px 28px' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 18 }}>
        <h1 style={{ margin: 0, fontSize: 22, color: '#0f2942' }}>Phiếu CTV &amp; Nhật ký AI</h1>
        <button type="button" onClick={unlockAll} style={secBtn}>
          🔓 Mở khóa AI tất cả
        </button>
      </header>

      {/* Clean Tab Switcher */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <button type="button" onClick={() => setTab('tickets')} style={tab === 'tickets' ? activeTab : idleTab}>
          ⚑ Phiếu chuyển CTV ({tickets.filter((t) => t.state !== 'resolved').length} đang mở)
        </button>
        <button type="button" onClick={() => setTab('logs')} style={tab === 'logs' ? activeTab : idleTab}>
          ▤ Nhật ký phân tích AI ({responses.length})
        </button>
      </div>

      {notice && (
        <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e3a8a', padding: '10px 14px', borderRadius: 8, marginBottom: 14, fontSize: 13, fontWeight: 600 }}>
          {notice}
        </div>
      )}

      {tab === 'tickets' ? (
        <section style={card}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h2 style={{ margin: 0, fontSize: 15, color: '#0f2942' }}>Danh sách phiếu hỗ trợ ({filteredTickets.length})</h2>
            <div style={{ display: 'flex', gap: 6 }}>
              {(['all', 'open', 'resolved'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setTicketFilter(f)}
                  style={ticketFilter === f ? activeChip : idleChip}
                >
                  {f === 'all' ? 'Tất cả' : f === 'open' ? 'Đang mở' : 'Đã xử lý'}
                </button>
              ))}
            </div>
          </div>

          {filteredTickets.length === 0 ? (
            <p style={{ fontSize: 13, color: '#64748b' }}>Không có phiếu nào trong bộ lọc này.</p>
          ) : (
            <div style={{ display: 'grid', gap: 10 }}>
              {filteredTickets.map((t) => (
                <div
                  key={t.ticket_id}
                  style={{
                    border: '1px solid #e2e8f0',
                    borderLeft: `4px solid ${t.state === 'resolved' ? '#16a34a' : '#dc2626'}`,
                    borderRadius: 8,
                    padding: 12,
                    background: '#f8fafc',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: t.state === 'resolved' ? '#166534' : '#b91c1c' }}>
                      #{t.ticket_id.slice(0, 8)} • {t.state.toUpperCase()} • Phụ trách: {t.assignee_id ?? 'CTV'}
                    </span>
                    {t.state !== 'resolved' && (
                      <button type="button" onClick={() => resolveTicket(t.ticket_id)} style={resolveBtn}>
                        ✓ Đóng &amp; Mở khóa AI
                      </button>
                    )}
                  </div>
                  <div style={{ marginTop: 8, display: 'grid', gap: 6, fontSize: 13, color: '#1e293b', lineHeight: 1.5 }}>
                    {formatTicketLines(t.summary).map((ln, idx) => (
                      <div key={idx}>
                        {ln.label ? (
                          <>
                            <strong style={{ color: '#0f2942' }}>{ln.label}:</strong> {ln.text}
                          </>
                        ) : (
                          ln.text
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section style={card}>
          <h2 style={{ margin: '0 0 12px', fontSize: 15, color: '#0f2942' }}>Nhật ký phân tích &amp; phản hồi AI ({responses.length})</h2>
          {responses.length === 0 ? (
            <p style={{ fontSize: 13, color: '#64748b' }}>Chưa có dữ liệu phân tích AI.</p>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              {responses.map((r) => {
                const isMatched = r.validation_status === 'grounded';
                return (
                  <div
                    key={r.response_id}
                    style={{
                      border: '1px solid #e2e8f0',
                      borderLeft: `4px solid ${isMatched ? '#16a34a' : '#d97706'}`,
                      borderRadius: 8,
                      padding: 12,
                      background: '#f8fafc',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 700,
                          padding: '2px 8px',
                          borderRadius: 99,
                          background: isMatched ? '#dcfce7' : '#fef3c7',
                          color: isMatched ? '#166534' : '#92400e',
                        }}
                      >
                        {isMatched ? 'TỰ TRẢ LỜI THEO Q&A' : 'CHUYỂN CTV / GV'} • Khớp {r.match_score ?? 0}% (ngưỡng {r.threshold}%)
                      </span>
                      <span style={{ fontSize: 12, color: '#64748b' }}>
                        {r.model} • {r.latency_ms}ms
                      </span>
                    </div>

                    {r.topic_relation && r.topic_relation !== 'no_history' && (
                      <div
                        style={{
                          fontSize: 12,
                          marginBottom: 6,
                          padding: '4px 8px',
                          borderRadius: 6,
                          background: r.topic_relation === 'same_topic' ? '#eff6ff' : '#f1f5f9',
                          color: r.topic_relation === 'same_topic' ? '#1d4ed8' : '#475569',
                        }}
                      >
                        <strong>Kiểm duyệt chủ đề:</strong>{' '}
                        {r.topic_relation === 'same_topic'
                          ? `Cùng chủ đề (chọn lượt ${(r.selected_history_turns || []).map((t) => `#${t}`).join(', ') || 'trước'})`
                          : 'Chủ đề mới (bỏ qua lịch sử khác chủ đề)'}
                        {r.topic_gate_reason ? ` — ${r.topic_gate_reason}` : ''}
                      </div>
                    )}

                    {r.understood_question && (
                      <div style={{ fontSize: 13, marginBottom: 6, color: '#1e293b' }}>
                        <strong>Bot hiểu câu hỏi:</strong> {r.understood_question}
                      </div>
                    )}

                    {r.sub_questions && r.sub_questions.length > 1 && (
                      <div style={{ fontSize: 12, color: '#475569', marginBottom: 6 }}>
                        <strong>Tách ý hỏi:</strong> {r.sub_questions.join(' • ')}
                      </div>
                    )}

                    {isMatched ? (
                      <div style={{ fontSize: 13, whiteSpace: 'pre-wrap', color: '#0f172a', background: '#ffffff', padding: 10, borderRadius: 6, border: '1px solid #e2e8f0' }}>
                        {r.answer}
                      </div>
                    ) : (
                      <div style={{ fontSize: 13, color: '#9a3412', background: '#fff7ed', padding: 8, borderRadius: 6 }}>
                        <strong>Lý do chuyển CTV:</strong> {r.handoff_reason || 'Không đủ độ khớp với bộ Q&A mẫu.'}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </main>
  );
}

const card: React.CSSProperties = { background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 10, padding: 16 };
const secBtn: React.CSSProperties = { padding: '8px 12px', borderRadius: 7, border: '1px solid #cbd5e1', background: '#ffffff', color: '#0f172a', fontWeight: 600, fontSize: 13, cursor: 'pointer' };
const activeTab: React.CSSProperties = { padding: '9px 16px', borderRadius: 8, border: 'none', background: '#0f2942', color: '#ffffff', fontWeight: 700, fontSize: 13, cursor: 'pointer' };
const idleTab: React.CSSProperties = { padding: '9px 16px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#ffffff', color: '#334155', fontWeight: 600, fontSize: 13, cursor: 'pointer' };
const activeChip: React.CSSProperties = { padding: '4px 10px', borderRadius: 6, border: 'none', background: '#0f2942', color: '#ffffff', fontSize: 12, fontWeight: 700, cursor: 'pointer' };
const idleChip: React.CSSProperties = { padding: '4px 10px', borderRadius: 6, border: '1px solid #cbd5e1', background: '#ffffff', color: '#475569', fontSize: 12, cursor: 'pointer' };
const resolveBtn: React.CSSProperties = { padding: '4px 10px', borderRadius: 6, border: '1px solid #86efac', background: '#dcfce7', color: '#166534', fontSize: 12, fontWeight: 700, cursor: 'pointer' };
