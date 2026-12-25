'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

type FeedbackItem = {
  feedback_id: string;
  source: 'auto_chat' | 'form_upload' | 'manual';
  platform: 'zalo' | 'facebook';
  group_name: string;
  student_id: string;
  student_name: string;
  student_question: string;
  bot_answer: string;
  matched_qa_id: string;
  student_feedback: string;
  rating: number | null;
  sentiment: 'positive' | 'neutral' | 'negative';
  category: string;
  stage: 'pending_teacher' | 'teacher_fixed_qa' | 'escalated_to_ai' | 'ai_resolved';
  teacher_name: string;
  teacher_note: string;
  created_at: string;
};

type Stats = {
  total: number;
  from_form: number;
  from_chat: number;
  rated_count: number;
  avg_rating: number | null;
  positive: number;
  neutral: number;
  negative: number;
  pending_teacher: number;
  teacher_fixed_qa: number;
  escalated_to_ai: number;
  by_category: Array<{ category: string; count: number; pct: number; negative: number }>;
  by_class: Array<{ group_name: string; count: number; negative: number; avg_rating: number | null }>;
};

const EMPTY_STATS: Stats = {
  total: 0,
  from_form: 0,
  from_chat: 0,
  rated_count: 0,
  avg_rating: null,
  positive: 0,
  neutral: 0,
  negative: 0,
  pending_teacher: 0,
  teacher_fixed_qa: 0,
  escalated_to_ai: 0,
  by_category: [],
  by_class: [],
};

export default function StudentFeedbackPage() {
  const [items, setItems] = useState<FeedbackItem[]>([]);
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const [sourceFilter, setSourceFilter] = useState<'all' | 'form_upload' | 'auto_chat'>('all');
  const [stageFilter, setStageFilter] = useState<'all' | 'pending_teacher' | 'teacher_fixed_qa' | 'escalated_to_ai'>('all');
  const [notice, setNotice] = useState('');

  // Quick manual entry
  const [showAdd, setShowAdd] = useState(false);
  const [newGroup, setNewGroup] = useState('');
  const [newStudent, setNewStudent] = useState('');
  const [newRating, setNewRating] = useState('');
  const [newQuestion, setNewQuestion] = useState('');
  const [newFeedback, setNewFeedback] = useState('');

  // Teacher review drawer
  const [reviewing, setReviewing] = useState<FeedbackItem | null>(null);
  const [reviewOutcome, setReviewOutcome] = useState<'teacher_fixed_qa' | 'escalated_to_ai'>('teacher_fixed_qa');
  const [teacherName, setTeacherName] = useState('Giảng viên');
  const [teacherNote, setTeacherNote] = useState('');
  const [updatedAnswer, setUpdatedAnswer] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/feedback-loop', { cache: 'no-store' });
      const json = await res.json();
      setItems(Array.isArray(json.items) ? json.items : []);
      if (json.stats) setStats({ ...EMPTY_STATS, ...json.stats });
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  const filtered = useMemo(() => {
    return items.filter((it) => {
      if (sourceFilter !== 'all' && it.source !== sourceFilter) return false;
      if (stageFilter !== 'all' && it.stage !== stageFilter) return false;
      return true;
    });
  }, [items, sourceFilter, stageFilter]);

  async function handleUploadForm(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setNotice(`Đang tổng hợp file "${file.name}"...`);
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/api/feedback-loop/upload', { method: 'POST', body: fd });
    const json = await res.json();
    if (res.ok) {
      setNotice(`Đã nhập và tổng hợp ${json.imported_count} phản hồi từ "${file.name}"!`);
      await load();
    } else {
      setNotice(`Lỗi: ${json.detail ?? 'Không đọc được file Form'}`);
    }
    e.target.value = '';
  }

  async function handleCreate() {
    if (!newFeedback.trim()) {
      setNotice('Vui lòng nhập nội dung góp ý.');
      return;
    }
    const res = await fetch('/api/feedback-loop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create',
        group_name: newGroup.trim() || 'Chung',
        student_name: newStudent.trim() || 'Học viên',
        rating: newRating ? Number(newRating) : null,
        student_question: newQuestion.trim(),
        student_feedback: newFeedback.trim(),
      }),
    });
    if (res.ok) {
      setShowAdd(false);
      setNewGroup('');
      setNewStudent('');
      setNewRating('');
      setNewQuestion('');
      setNewFeedback('');
      setNotice('Đã thêm phản hồi học viên.');
      await load();
    }
  }

  async function handleSubmitReview() {
    if (!reviewing) return;
    const res = await fetch('/api/feedback-loop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'teacher_review',
        feedback_id: reviewing.feedback_id,
        outcome: reviewOutcome,
        teacher_name: teacherName.trim() || 'Giảng viên',
        teacher_note: teacherNote.trim(),
        updated_answer: reviewOutcome === 'teacher_fixed_qa' ? updatedAnswer.trim() : null,
      }),
    });
    const json = await res.json();
    if (res.ok) {
      setNotice(
        reviewOutcome === 'teacher_fixed_qa'
          ? json.qa_updated
            ? 'Đã tự cập nhật lại Kho Q&A.'
            : 'Đã đánh dấu GV tự xử lý Q&A.'
          : 'Đã đánh dấu cần gửi báo cáo sang Team AI.'
      );
      setReviewing(null);
      setTeacherNote('');
      setUpdatedAnswer('');
      await load();
    }
  }

  async function handleDelete(fid: string) {
    await fetch('/api/feedback-loop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete', feedback_id: fid }),
    });
    await load();
  }

  return (
    <main style={{ maxWidth: 1180, margin: '0 auto', padding: '24px 28px', boxSizing: 'border-box' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 18 }}>
        <h1 style={{ margin: 0, fontSize: 22, color: '#0f2942' }}>Feedback Học viên</h1>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <label style={{ ...primaryBtn, background: '#0f766e', display: 'inline-block' }}>
            📤 Tải lên Form (.xlsx / .csv)
            <input type="file" accept=".xlsx,.csv" onChange={handleUploadForm} style={{ display: 'none' }} />
          </label>
          <a href="/api/feedback-loop?template=excel" download="Mau_Form_Feedback_Hoc_Vien.xlsx" style={{ ...secBtn, textDecoration: 'none' }}>
            📥 Tải Form mẫu
          </a>
          <button type="button" onClick={() => setShowAdd(!showAdd)} style={secBtn}>
            + Nhập 1 dòng
          </button>
          <a href="/api/feedback-loop?export=excel" download="Bao_Cao_Tong_Hop_Feedback_APA.xlsx" style={{ ...primaryBtn, textDecoration: 'none' }}>
            📊 Xuất Excel tổng hợp
          </a>
        </div>
      </header>

      {/* 4 KPI Cards */}
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14, marginBottom: 16 }}>
        <div style={kpiCard}>
          <div style={kpiLabel}>TỔNG PHẢN HỒI</div>
          <div style={kpiVal}>{stats.total}</div>
        </div>
        <div style={kpiCard}>
          <div style={kpiLabel}>ĐIỂM ĐÁNH GIÁ TB</div>
          <div style={kpiVal}>{stats.avg_rating != null ? `${stats.avg_rating} / 5 ★` : '—'}</div>
        </div>
        <div style={kpiCard}>
          <div style={kpiLabel}>PHẢN HỒI TIÊU CỰC</div>
          <div style={{ ...kpiVal, color: stats.negative > 0 ? '#dc2626' : '#0f2942' }}>{stats.negative}</div>
        </div>
        <div style={kpiCard}>
          <div style={kpiLabel}>ĐÁNH DẤU GỬI TEAM AI</div>
          <div style={{ ...kpiVal, color: stats.escalated_to_ai > 0 ? '#d97706' : '#0f2942' }}>{stats.escalated_to_ai}</div>
        </div>
      </section>

      {notice && (
        <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e3a8a', padding: '10px 14px', borderRadius: 8, marginBottom: 14, fontSize: 13, fontWeight: 600 }}>
          {notice}
        </div>
      )}

      {/* Auto-Aggregation Summary Panels */}
      <section style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 16, marginBottom: 16 }}>
        <div style={card}>
          <div style={panelTitle}>Tổng hợp theo Nhóm vấn đề</div>
          {stats.by_category.length === 0 ? (
            <p style={emptyText}>Chưa có dữ liệu.</p>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {stats.by_category.map((c) => (
                <div key={c.category}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 3 }}>
                    <span style={{ fontWeight: 600, color: '#0f172a' }}>{c.category}</span>
                    <span style={{ color: '#475569' }}>
                      {c.count} ({c.pct}%) {c.negative > 0 ? `• ${c.negative} tiêu cực` : ''}
                    </span>
                  </div>
                  <div style={{ height: 6, borderRadius: 99, background: '#e2e8f0', overflow: 'hidden' }}>
                    <div style={{ width: `${c.pct}%`, height: '100%', background: c.negative > 0 ? '#dc2626' : '#0f2942' }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={card}>
          <div style={panelTitle}>Tổng hợp theo Lớp / Nhóm</div>
          {stats.by_class.length === 0 ? (
            <p style={emptyText}>Chưa có dữ liệu.</p>
          ) : (
            <div style={{ display: 'grid', gap: 6 }}>
              {stats.by_class.map((g) => (
                <div key={g.group_name} style={sumRow}>
                  <span style={{ fontWeight: 600, fontSize: 13, color: '#0f172a' }}>{g.group_name}</span>
                  <span style={{ fontSize: 12, color: '#475569' }}>
                    {g.count} phản hồi {g.avg_rating != null ? `• ${g.avg_rating}★` : ''} {g.negative > 0 ? `• ${g.negative} tiêu cực` : ''}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Manual 1-row Form */}
      {showAdd && (
        <section style={{ ...card, marginBottom: 16 }}>
          <div style={panelTitle}>Nhập phản hồi học viên</div>
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 120px', gap: 10 }}>
              <input value={newStudent} onChange={(e) => setNewStudent(e.target.value)} placeholder="Họ tên học viên" style={input} />
              <input value={newGroup} onChange={(e) => setNewGroup(e.target.value)} placeholder="Lớp / Nhóm" style={input} />
              <select value={newRating} onChange={(e) => setNewRating(e.target.value)} style={input}>
                <option value="">Điểm ★</option>
                <option value="5">5 ★</option>
                <option value="4">4 ★</option>
                <option value="3">3 ★</option>
                <option value="2">2 ★</option>
                <option value="1">1 ★</option>
              </select>
            </div>
            <input value={newQuestion} onChange={(e) => setNewQuestion(e.target.value)} placeholder="Câu hỏi / Chủ đề" style={input} />
            <textarea rows={2} value={newFeedback} onChange={(e) => setNewFeedback(e.target.value)} placeholder="Nội dung góp ý của học viên" style={input} />
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" onClick={handleCreate} style={primaryBtn}>Lưu</button>
              <button type="button" onClick={() => setShowAdd(false)} style={secBtn}>Hủy</button>
            </div>
          </div>
        </section>
      )}

      {/* Teacher Review Panel */}
      {reviewing && (
        <section style={{ ...card, marginBottom: 16, borderColor: '#93c5fd', background: '#f8fafc' }}>
          <div style={panelTitle}>Giáo viên phân loại #{reviewing.feedback_id}</div>
          <div style={{ fontSize: 13, marginBottom: 10, padding: 10, borderRadius: 7, background: '#ffffff', border: '1px solid #e2e8f0' }}>
            <div><strong>Góp ý:</strong> {reviewing.student_feedback}</div>
            {reviewing.bot_answer && <div style={{ marginTop: 4, color: '#475569' }}><strong>Bot trả lời:</strong> {reviewing.bot_answer}</div>}
          </div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setReviewOutcome('teacher_fixed_qa')} style={reviewOutcome === 'teacher_fixed_qa' ? activeGreen : secBtn}>
              TH1: GV tự sửa lại Q&amp;A
            </button>
            <button type="button" onClick={() => setReviewOutcome('escalated_to_ai')} style={reviewOutcome === 'escalated_to_ai' ? activeRed : secBtn}>
              TH2: Q&amp;A đúng — Đánh dấu gửi Team AI
            </button>
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            <input value={teacherName} onChange={(e) => setTeacherName(e.target.value)} placeholder="Tên Giáo viên" style={input} />
            {reviewOutcome === 'teacher_fixed_qa' && (
              <textarea rows={2} value={updatedAnswer} onChange={(e) => setUpdatedAnswer(e.target.value)} placeholder="Câu trả lời Q&A chuẩn sau khi sửa (tự cập nhật vào Kho Q&A nếu khớp mã)" style={input} />
            )}
            <textarea rows={2} value={teacherNote} onChange={(e) => setTeacherNote(e.target.value)} placeholder="Ghi chú tổng hợp" style={input} />
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" onClick={handleSubmitReview} style={primaryBtn}>Xác nhận</button>
              <button type="button" onClick={() => setReviewing(null)} style={secBtn}>Hủy</button>
            </div>
          </div>
        </section>
      )}

      {/* Student Feedback List */}
      <section style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
          <div style={{ fontWeight: 700, fontSize: 15, color: '#0f2942' }}>
            Danh sách phản hồi ({filtered.length}/{items.length})
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value as any)} style={{ ...input, width: 155 }}>
              <option value="all">Tất cả nguồn</option>
              <option value="form_upload">Từ Form tải lên</option>
              <option value="auto_chat">Từ Chat Zalo/FB</option>
            </select>
            <select value={stageFilter} onChange={(e) => setStageFilter(e.target.value as any)} style={{ ...input, width: 185 }}>
              <option value="all">Tất cả trạng thái</option>
              <option value="pending_teacher">Chờ GV kiểm tra</option>
              <option value="teacher_fixed_qa">TH1: GV tự sửa</option>
              <option value="escalated_to_ai">TH2: Gửi Team AI</option>
            </select>
          </div>
        </div>

        {filtered.length === 0 ? (
          <p style={emptyText}>Chưa có phản hồi nào.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', textAlign: 'left' }}>
                  <th style={th}>Học viên / Lớp</th>
                  <th style={{ ...th, width: 70 }}>Nguồn</th>
                  <th style={{ ...th, width: 65 }}>Điểm</th>
                  <th style={{ ...th, width: 145 }}>Nhóm vấn đề</th>
                  <th style={th}>Nội dung góp ý</th>
                  <th style={{ ...th, width: 135 }}>Trạng thái GV</th>
                  <th style={{ ...th, width: 120 }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((it) => (
                  <tr key={it.feedback_id} style={{ borderBottom: '1px solid #f1f5f9', verticalAlign: 'top' }}>
                    <td style={td}>
                      <div style={{ fontWeight: 700, color: '#0f172a' }}>{it.student_name}</div>
                      <div style={{ fontSize: 11, color: '#64748b' }}>{it.group_name}</div>
                    </td>
                    <td style={td}>
                      <span style={pill('#f1f5f9', '#334155')}>
                        {it.source === 'form_upload' ? 'Form' : it.source === 'auto_chat' ? 'Chat' : 'Tay'}
                      </span>
                    </td>
                    <td style={{ ...td, fontWeight: 700, color: '#0f2942' }}>
                      {it.rating != null ? `${it.rating}★` : '—'}
                    </td>
                    <td style={td}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#1e293b' }}>{it.category}</div>
                      <div style={{ marginTop: 3 }}>
                        <span style={sentimentBadge(it.sentiment)}>
                          {it.sentiment === 'positive' ? 'Tích cực' : it.sentiment === 'negative' ? 'Tiêu cực' : 'Trung tính'}
                        </span>
                      </div>
                    </td>
                    <td style={{ ...td, minWidth: 220 }}>
                      <div style={{ color: '#0f172a' }}>{it.student_feedback}</div>
                      {it.student_question && <div style={{ fontSize: 11, color: '#64748b', marginTop: 3 }}>Chủ đề: {it.student_question}</div>}
                      {it.teacher_note && <div style={{ fontSize: 11, color: '#1d4ed8', marginTop: 3 }}>GV: {it.teacher_note}</div>}
                    </td>
                    <td style={td}>
                      <span style={stageBadge(it.stage)}>{stageLabel(it.stage)}</span>
                    </td>
                    <td style={td}>
                      <div style={{ display: 'flex', gap: 5 }}>
                        <button
                          type="button"
                          onClick={() => {
                            setReviewing(it);
                            setReviewOutcome(it.stage === 'escalated_to_ai' ? 'escalated_to_ai' : 'teacher_fixed_qa');
                            setUpdatedAnswer(it.bot_answer || '');
                            setTeacherNote(it.teacher_note || '');
                          }}
                          style={miniBtn}
                        >
                          Phân loại
                        </button>
                        <button type="button" onClick={() => handleDelete(it.feedback_id)} style={delBtn}>Xóa</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}

function stageLabel(stage: FeedbackItem['stage']): string {
  if (stage === 'pending_teacher') return 'Chờ GV xem';
  if (stage === 'teacher_fixed_qa') return 'TH1 • GV tự sửa';
  if (stage === 'escalated_to_ai') return 'TH2 • Gửi Team AI';
  return 'Đã xử lý';
}

function stageBadge(stage: FeedbackItem['stage']): React.CSSProperties {
  const map: Record<FeedbackItem['stage'], [string, string]> = {
    pending_teacher: ['#fef3c7', '#92400e'],
    teacher_fixed_qa: ['#dcfce7', '#166534'],
    escalated_to_ai: ['#fee2e2', '#991b1b'],
    ai_resolved: ['#dbeafe', '#1d4ed8'],
  };
  const [bg, color] = map[stage];
  return pill(bg, color);
}

function sentimentBadge(s: FeedbackItem['sentiment']): React.CSSProperties {
  if (s === 'positive') return pill('#dcfce7', '#166534');
  if (s === 'negative') return pill('#fee2e2', '#991b1b');
  return pill('#f1f5f9', '#475569');
}

function pill(bg: string, color: string): React.CSSProperties {
  return { fontSize: 11, fontWeight: 700, padding: '2px 7px', borderRadius: 99, background: bg, color, whiteSpace: 'nowrap' };
}

const card: React.CSSProperties = { background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 10, padding: 16, minWidth: 0 };
const kpiCard: React.CSSProperties = { background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 10, padding: '14px 16px', minWidth: 0 };
const kpiLabel: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: '#64748b', letterSpacing: '0.04em' };
const kpiVal: React.CSSProperties = { fontSize: 22, fontWeight: 800, color: '#0f2942', marginTop: 6 };
const panelTitle: React.CSSProperties = { fontWeight: 700, fontSize: 14, color: '#0f2942', marginBottom: 10 };
const sumRow: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '7px 10px', borderRadius: 7, background: '#f8fafc', border: '1px solid #e2e8f0' };
const emptyText: React.CSSProperties = { fontSize: 13, color: '#64748b', margin: '4px 0 0' };
const input: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 7, border: '1px solid #cbd5e1', fontSize: 13, background: '#ffffff' };
const primaryBtn: React.CSSProperties = { padding: '8px 14px', borderRadius: 7, border: 'none', background: '#0f2942', color: '#ffffff', fontWeight: 700, fontSize: 13, cursor: 'pointer' };
const secBtn: React.CSSProperties = { padding: '8px 12px', borderRadius: 7, border: '1px solid #cbd5e1', background: '#ffffff', color: '#0f172a', fontWeight: 600, fontSize: 13, cursor: 'pointer' };
const activeGreen: React.CSSProperties = { padding: '8px 12px', borderRadius: 7, border: '1px solid #16a34a', background: '#dcfce7', color: '#166534', fontWeight: 700, fontSize: 13, cursor: 'pointer' };
const activeRed: React.CSSProperties = { padding: '8px 12px', borderRadius: 7, border: '1px solid #dc2626', background: '#fee2e2', color: '#991b1b', fontWeight: 700, fontSize: 13, cursor: 'pointer' };
const miniBtn: React.CSSProperties = { padding: '4px 8px', borderRadius: 6, border: '1px solid #cbd5e1', background: '#f8fafc', color: '#0f172a', fontSize: 11, fontWeight: 600, cursor: 'pointer' };
const delBtn: React.CSSProperties = { padding: '4px 8px', borderRadius: 6, border: '1px solid #fecaca', background: '#fee2e2', color: '#991b1b', fontSize: 11, fontWeight: 600, cursor: 'pointer' };
const th: React.CSSProperties = { padding: '10px 8px', fontSize: 12, fontWeight: 700, color: '#475569' };
const td: React.CSSProperties = { padding: '10px 8px' };
