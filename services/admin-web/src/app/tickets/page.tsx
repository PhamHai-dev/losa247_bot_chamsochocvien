'use client';

import { useCallback, useEffect, useState } from 'react';
import { IconCheck } from '../../components/Icons';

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

function formatDateTimeVN(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const time = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
  const date = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);
  return `${time} • ${date}`;
}

function toVNDateKey(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const y = parts.find((p) => p.type === 'year')?.value ?? '';
  const m = parts.find((p) => p.type === 'month')?.value ?? '';
  const day = parts.find((p) => p.type === 'day')?.value ?? '';
  return y && m && day ? `${y}-${m}-${day}` : '';
}

function formatTicketLines(rawSummary: string): Array<{ label?: string; text: string }> {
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
      const normalizedLabel = m[1].toLowerCase().startsWith('câu hỏi')
        ? 'Câu hỏi'
        : m[1].toLowerCase().startsWith('lý do')
        ? 'Lý do'
        : m[1];
      return { label: normalizedLabel, text: m[2].trim() };
    }
    return { text: part };
  });
}

export default function TicketsAndLogsPage() {
  const [tab, setTab] = useState<'tickets' | 'logs'>('tickets');
  const [ticketFilter, setTicketFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [selectedDate, setSelectedDate] = useState('');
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
    const t = setInterval(load, 5000);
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
    setNotice('Đã mở khóa AI tất cả phiên.');
    await load();
  }

  const dateMatchedTickets = selectedDate
    ? tickets.filter((t) => toVNDateKey(t.created_at) === selectedDate)
    : tickets;
  const openCount = dateMatchedTickets.filter((t) => t.state !== 'resolved').length;
  const resolvedCount = dateMatchedTickets.length - openCount;
  const filteredTickets = dateMatchedTickets.filter((t) => {
    if (ticketFilter === 'open') return t.state !== 'resolved';
    if (ticketFilter === 'resolved') return t.state === 'resolved';
    return true;
  });
  const filteredResponses = selectedDate
    ? responses.filter((r) => toVNDateKey(r.created_at) === selectedDate)
    : responses;

  return (
    <main className="cx-page">
      <div className="cx-page-header">
        <h1 className="cx-h1">Phiếu CTV &amp; Log AI</h1>
        <button type="button" onClick={unlockAll} className="cx-btn cx-btn-secondary">
          Mở khóa AI tất cả
        </button>
      </div>

      {/* Cognexa Summary Counters Strip */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 18, fontSize: 13, marginBottom: 8, flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 6, height: 6, borderRadius: 99, background: 'var(--primary)' }} />
          <strong>{openCount}</strong> <span style={{ color: 'var(--secondary)' }}>Đang mở</span>
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 6, height: 6, borderRadius: 99, background: 'var(--green)' }} />
          <strong>{resolvedCount}</strong> <span style={{ color: 'var(--secondary)' }}>Đã xử lý</span>
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 6, height: 6, borderRadius: 99, background: 'var(--blue)' }} />
          <strong>{filteredResponses.length}</strong> <span style={{ color: 'var(--secondary)' }}>Log AI</span>
        </span>
      </div>

      {/* Cognexa Underline Tabs */}
      <div className="cx-tabs">
        <button type="button" onClick={() => setTab('tickets')} className={`cx-tab${tab === 'tickets' ? ' active' : ''}`}>
          Phiếu chuyển CTV
          <span className="cx-tab-count">{openCount}</span>
        </button>
        <button type="button" onClick={() => setTab('logs')} className={`cx-tab${tab === 'logs' ? ' active' : ''}`}>
          Nhật ký phân tích AI
          <span className="cx-tab-count">{filteredResponses.length}</span>
        </button>
      </div>

      {notice && <div className="cx-notice">{notice}</div>}

      {tab === 'tickets' ? (
        <section className="cx-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <h2 className="cx-h2">Danh sách phiếu hỗ trợ</h2>
              <span className="cx-tab-count">{filteredTickets.length}</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="cx-input"
                  style={{ width: 148, minHeight: 28, height: 28, padding: '0 8px', fontSize: 12 }}
                  title="Lọc theo ngày"
                />
                {selectedDate && (
                  <button
                    type="button"
                    onClick={() => setSelectedDate('')}
                    className="cx-btn cx-btn-secondary cx-btn-sm"
                    style={{ padding: '0 7px' }}
                    title="Bỏ lọc ngày"
                  >
                    ×
                  </button>
                )}
              </div>
              {(['all', 'open', 'resolved'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setTicketFilter(f)}
                  className={`cx-btn cx-btn-sm ${ticketFilter === f ? 'cx-btn-primary' : 'cx-btn-secondary'}`}
                >
                  {f === 'all' ? 'Tất cả' : f === 'open' ? 'Đang mở' : 'Đã xử lý'}
                </button>
              ))}
            </div>
          </div>

          {filteredTickets.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--muted)' }}>
              {selectedDate ? 'Không có phiếu hỗ trợ nào trong ngày đã chọn.' : 'Chưa có phiếu hỗ trợ nào.'}
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 10 }}>
              {filteredTickets.map((t) => {
                const done = t.state === 'resolved';
                return (
                  <div
                    key={t.ticket_id}
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 9,
                      padding: '13px 15px',
                      background: 'var(--surface-alt)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className={`cx-badge ${done ? 'green' : 'rose'}`}>
                          <span className="cx-badge-dot" />
                          {done ? 'Đã xử lý' : 'Đang mở'}
                        </span>
                        <span style={{ fontFamily: 'monospace', fontSize: 12, fontWeight: 600, color: 'var(--text)' }}>
                          #{t.ticket_id.slice(0, 8)}
                        </span>
                        <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                          Phụ trách: {t.assignee_id ?? 'CTV'}
                        </span>
                        <span className="cx-badge" style={{ fontSize: 11 }}>
                          {formatDateTimeVN(t.created_at)}
                        </span>
                      </div>
                      {!done && (
                        <button type="button" onClick={() => resolveTicket(t.ticket_id)} className="cx-btn cx-btn-green cx-btn-sm">
                          <IconCheck size={13} /> Đóng &amp; Mở khóa AI
                        </button>
                      )}
                    </div>

                    <div style={{ marginTop: 10, display: 'grid', gap: 6, fontSize: 13, lineHeight: 1.55, color: 'var(--text)' }}>
                      {formatTicketLines(t.summary).map((ln, idx) => (
                        <div key={idx}>
                          {ln.label ? (
                            <>
                              <strong style={{ color: 'var(--text)' }}>{ln.label}:</strong>{' '}
                              <span style={{ color: 'var(--secondary)' }}>{ln.text}</span>
                            </>
                          ) : (
                            <span style={{ color: 'var(--secondary)' }}>{ln.text}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <section className="cx-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <h2 className="cx-h2">Nhật ký phân tích AI</h2>
              <span className="cx-tab-count">{filteredResponses.length}</span>
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="cx-input"
                style={{ width: 148, minHeight: 28, height: 28, padding: '0 8px', fontSize: 12 }}
                title="Lọc theo ngày"
              />
              {selectedDate && (
                <button
                  type="button"
                  onClick={() => setSelectedDate('')}
                  className="cx-btn cx-btn-secondary cx-btn-sm"
                  style={{ padding: '0 7px' }}
                  title="Bỏ lọc ngày"
                >
                  ×
                </button>
              )}
            </div>
          </div>
          {filteredResponses.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--muted)' }}>
              {selectedDate ? 'Không có nhật ký AI nào trong ngày đã chọn.' : 'Chưa có dữ liệu phân tích AI.'}
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 12 }}>
              {filteredResponses.map((r) => {
                const isMatched = r.validation_status === 'grounded';
                return (
                  <div
                    key={r.response_id}
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 9,
                      padding: '13px 15px',
                      background: 'var(--surface-alt)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className={`cx-badge ${isMatched ? 'green' : 'amber'}`}>
                          <span className="cx-badge-dot" />
                          {isMatched ? 'Tự trả lời' : 'Chuyển CTV'} • {r.match_score ?? 0}% (ngưỡng {r.threshold}%)
                        </span>
                        {r.topic_relation && r.topic_relation !== 'no_history' && (
                          <span className={`cx-badge ${r.topic_relation === 'same_topic' ? 'violet' : ''}`}>
                            {r.topic_relation === 'same_topic'
                              ? `Cùng chủ đề (${(r.selected_history_turns || []).map((t) => `#${t}`).join(', ') || 'trước'})`
                              : 'Chủ đề mới'}
                          </span>
                        )}
                      </div>
                      <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                        {formatDateTimeVN(r.created_at)} • {r.latency_ms}ms
                      </span>
                    </div>

                    {r.understood_question && (
                      <div style={{ fontSize: 13, marginBottom: 6 }}>
                        <strong>Câu hỏi:</strong> <span style={{ color: 'var(--secondary)' }}>{r.understood_question}</span>
                      </div>
                    )}

                    {r.sub_questions && r.sub_questions.length > 1 && (
                      <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 8 }}>
                        <strong>Ý hỏi:</strong> {r.sub_questions.join(' • ')}
                      </div>
                    )}

                    {isMatched ? (
                      <div
                        style={{
                          fontSize: 13,
                          whiteSpace: 'pre-wrap',
                          color: 'var(--text)',
                          background: 'var(--surface)',
                          padding: '10px 12px',
                          borderRadius: 7,
                          border: '1px solid var(--border)',
                        }}
                      >
                        {r.answer}
                      </div>
                    ) : (
                      <div
                        style={{
                          fontSize: 13,
                          color: 'var(--amber)',
                          background: 'var(--amber-soft)',
                          border: '1px solid var(--amber-border)',
                          padding: '9px 12px',
                          borderRadius: 7,
                        }}
                      >
                        <strong>Lý do:</strong> {r.handoff_reason || 'Không đủ độ khớp với Q&A mẫu.'}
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
