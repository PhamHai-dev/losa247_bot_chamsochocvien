'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { IconDownload, IconPlus, IconSparkle, IconStar, IconTicket, IconUpload } from '../../components/Icons';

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

function initials(name: string): string {
  const parts = (name || 'HV').trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export default function StudentFeedbackPage() {
  const [items, setItems] = useState<FeedbackItem[]>([]);
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const [sourceFilter, setSourceFilter] = useState<'all' | 'form_upload' | 'auto_chat'>('all');
  const [stageFilter, setStageFilter] = useState<'all' | 'pending_teacher' | 'teacher_fixed_qa' | 'escalated_to_ai'>('all');
  const [notice, setNotice] = useState('');

  const [showAdd, setShowAdd] = useState(false);
  const [newGroup, setNewGroup] = useState('');
  const [newStudent, setNewStudent] = useState('');
  const [newRating, setNewRating] = useState('');
  const [newQuestion, setNewQuestion] = useState('');
  const [newFeedback, setNewFeedback] = useState('');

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
    const t = setInterval(load, 6000);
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
    setNotice(`Đang tổng hợp "${file.name}"...`);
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
          : 'Đã đánh dấu gửi Team AI.'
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
    <main className="cx-page">
      <div className="cx-page-header">
        <h1 className="cx-h1">Feedback Học viên</h1>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <a href="/api/feedback-loop?template=excel" download="Mau_Form_Feedback_Hoc_Vien.xlsx" className="cx-btn cx-btn-secondary">
            <IconDownload size={14} /> Form mẫu
          </a>
          <button type="button" onClick={() => setShowAdd(!showAdd)} className="cx-btn cx-btn-secondary">
            <IconPlus size={14} /> Nhập 1 dòng
          </button>
          <a href="/api/feedback-loop?export=excel" download="Bao_Cao_Tong_Hop_Feedback_APA.xlsx" className="cx-btn cx-btn-secondary">
            <IconDownload size={14} /> Xuất Excel
          </a>
          <label className="cx-btn cx-btn-primary">
            <IconUpload size={14} /> Tải lên Form (.xlsx / .csv)
            <input type="file" accept=".xlsx,.csv" onChange={handleUploadForm} style={{ display: 'none' }} />
          </label>
        </div>
      </div>

      {/* 4 Cognexa KPI Cards */}
      <section className="cx-stats-grid">
        <div className="cx-stat-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--secondary)' }}>Tổng phản hồi</span>
            <span className="cx-kpi-icon violet"><IconSparkle size={14} /></span>
          </div>
          <div className="cx-stat-value">{stats.total}</div>
          <div style={{ fontSize: 12, color: 'var(--muted)' }}>
            Form: {stats.from_form} • Chat: {stats.from_chat}
          </div>
        </div>

        <div className="cx-stat-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--secondary)' }}>Điểm đánh giá TB</span>
            <span className="cx-kpi-icon amber"><IconStar size={14} /></span>
          </div>
          <div className="cx-stat-value">
            {stats.avg_rating != null ? `${stats.avg_rating}` : '—'}
            {stats.avg_rating != null && <span style={{ fontSize: 16, color: 'var(--muted)', fontWeight: 500 }}>/5</span>}
          </div>
          <div style={{ fontSize: 12, color: 'var(--muted)' }}>{stats.rated_count} lượt chấm sao</div>
        </div>

        <div className="cx-stat-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--secondary)' }}>Phản hồi tiêu cực</span>
            <span className="cx-kpi-icon rose"><IconTicket size={14} /></span>
          </div>
          <div className="cx-stat-value" style={{ color: stats.negative > 0 ? 'var(--rose)' : undefined }}>{stats.negative}</div>
          <div style={{ fontSize: 12, color: 'var(--green)' }}>Tích cực: {stats.positive}</div>
        </div>

        <div className="cx-stat-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--secondary)' }}>Đánh dấu gửi Team AI</span>
            <span className="cx-kpi-icon blue"><IconSparkle size={14} /></span>
          </div>
          <div className="cx-stat-value" style={{ color: stats.escalated_to_ai > 0 ? 'var(--primary)' : undefined }}>{stats.escalated_to_ai}</div>
          <div style={{ fontSize: 12, color: 'var(--muted)' }}>GV tự sửa: {stats.teacher_fixed_qa}</div>
        </div>
      </section>

      {notice && <div className="cx-notice">{notice}</div>}

      {/* Auto-Aggregation Summary Row */}
      <section className="cx-grid-2" style={{ marginBottom: 16 }}>
        <div className="cx-card">
          <h2 className="cx-h2" style={{ marginBottom: 12 }}>Tổng hợp theo Nhóm vấn đề</h2>
          {stats.by_category.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--muted)' }}>Chưa có dữ liệu.</div>
          ) : (
            <div style={{ display: 'grid', gap: 10 }}>
              {stats.by_category.map((c) => (
                <div key={c.category}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 5 }}>
                    <span style={{ fontWeight: 500 }}>{c.category}</span>
                    <span style={{ color: 'var(--secondary)' }}>
                      {c.count} ({c.pct}%) {c.negative > 0 ? `• ${c.negative} tiêu cực` : ''}
                    </span>
                  </div>
                  <div style={{ height: 6, borderRadius: 99, background: 'var(--border)', overflow: 'hidden' }}>
                    <div style={{ width: `${c.pct}%`, height: '100%', background: c.negative > 0 ? 'var(--rose)' : 'var(--primary-btn)', borderRadius: 99 }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="cx-card">
          <h2 className="cx-h2" style={{ marginBottom: 12 }}>Tổng hợp theo Lớp / Nhóm</h2>
          {stats.by_class.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--muted)' }}>Chưa có dữ liệu.</div>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {stats.by_class.map((g) => (
                <div
                  key={g.group_name}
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
                  <span style={{ fontWeight: 600, fontSize: 13 }}>{g.group_name}</span>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <span className="cx-badge">{g.count} phản hồi</span>
                    {g.avg_rating != null && <span className="cx-badge amber">{g.avg_rating} ★</span>}
                    {g.negative > 0 && <span className="cx-badge rose">{g.negative} tiêu cực</span>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {showAdd && (
        <section className="cx-card" style={{ marginBottom: 16 }}>
          <h2 className="cx-h2" style={{ marginBottom: 12 }}>Nhập phản hồi học viên</h2>
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 120px', gap: 10 }}>
              <input value={newStudent} onChange={(e) => setNewStudent(e.target.value)} placeholder="Họ tên học viên" className="cx-input" />
              <input value={newGroup} onChange={(e) => setNewGroup(e.target.value)} placeholder="Lớp / Nhóm" className="cx-input" />
              <select value={newRating} onChange={(e) => setNewRating(e.target.value)} className="cx-input">
                <option value="">Điểm ★</option>
                <option value="5">5 ★</option>
                <option value="4">4 ★</option>
                <option value="3">3 ★</option>
                <option value="2">2 ★</option>
                <option value="1">1 ★</option>
              </select>
            </div>
            <input value={newQuestion} onChange={(e) => setNewQuestion(e.target.value)} placeholder="Câu hỏi / Chủ đề" className="cx-input" />
            <textarea rows={2} value={newFeedback} onChange={(e) => setNewFeedback(e.target.value)} placeholder="Nội dung góp ý của học viên" className="cx-input" />
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" onClick={handleCreate} className="cx-btn cx-btn-primary">Lưu</button>
              <button type="button" onClick={() => setShowAdd(false)} className="cx-btn cx-btn-secondary">Hủy</button>
            </div>
          </div>
        </section>
      )}

      {reviewing && (
        <section className="cx-card" style={{ marginBottom: 16, borderColor: 'var(--primary-border)', background: 'var(--surface-alt)' }}>
          <h2 className="cx-h2" style={{ marginBottom: 10 }}>Giáo viên phân loại #{reviewing.feedback_id}</h2>
          <div style={{ fontSize: 13, marginBottom: 12, padding: '10px 12px', borderRadius: 8, background: 'var(--surface)', border: '1px solid var(--border)' }}>
            <div><strong>Góp ý:</strong> {reviewing.student_feedback}</div>
            {reviewing.bot_answer && <div style={{ marginTop: 4, color: 'var(--secondary)' }}><strong>Bot trả lời:</strong> {reviewing.bot_answer}</div>}
          </div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setReviewOutcome('teacher_fixed_qa')} className={`cx-btn ${reviewOutcome === 'teacher_fixed_qa' ? 'cx-btn-green' : 'cx-btn-secondary'}`}>
              TH1: GV tự sửa lại Q&amp;A
            </button>
            <button type="button" onClick={() => setReviewOutcome('escalated_to_ai')} className={`cx-btn ${reviewOutcome === 'escalated_to_ai' ? 'cx-btn-danger' : 'cx-btn-secondary'}`}>
              TH2: Q&amp;A đúng — Đánh dấu gửi Team AI
            </button>
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            <input value={teacherName} onChange={(e) => setTeacherName(e.target.value)} placeholder="Tên Giáo viên" className="cx-input" />
            {reviewOutcome === 'teacher_fixed_qa' && (
              <textarea rows={2} value={updatedAnswer} onChange={(e) => setUpdatedAnswer(e.target.value)} placeholder="Câu trả lời Q&A chuẩn sau khi sửa" className="cx-input" />
            )}
            <textarea rows={2} value={teacherNote} onChange={(e) => setTeacherNote(e.target.value)} placeholder="Ghi chú tổng hợp" className="cx-input" />
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" onClick={handleSubmitReview} className="cx-btn cx-btn-primary">Xác nhận</button>
              <button type="button" onClick={() => setReviewing(null)} className="cx-btn cx-btn-secondary">Hủy</button>
            </div>
          </div>
        </section>
      )}

      {/* Feedback Table */}
      <section className="cx-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '14px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h2 className="cx-h2">Danh sách phản hồi</h2>
            <span className="cx-tab-count">{filtered.length}/{items.length}</span>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value as any)} className="cx-input" style={{ width: 150 }}>
              <option value="all">Tất cả nguồn</option>
              <option value="form_upload">Từ Form</option>
              <option value="auto_chat">Từ Chat</option>
            </select>
            <select value={stageFilter} onChange={(e) => setStageFilter(e.target.value as any)} className="cx-input" style={{ width: 175 }}>
              <option value="all">Tất cả trạng thái</option>
              <option value="pending_teacher">Chờ GV xem</option>
              <option value="teacher_fixed_qa">TH1: GV tự sửa</option>
              <option value="escalated_to_ai">TH2: Gửi Team AI</option>
            </select>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div style={{ padding: '20px', fontSize: 13, color: 'var(--muted)', borderTop: '1px solid var(--border)' }}>Chưa có phản hồi nào.</div>
        ) : (
          <div className="cx-table-wrap">
            <table className="cx-table">
              <thead>
                <tr>
                  <th>Học viên / Lớp</th>
                  <th style={{ width: 78 }}>Nguồn</th>
                  <th style={{ width: 70 }}>Điểm</th>
                  <th style={{ width: 165 }}>Nhóm vấn đề</th>
                  <th>Nội dung góp ý</th>
                  <th style={{ width: 140 }}>Trạng thái</th>
                  <th style={{ width: 135 }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((it) => (
                  <tr key={it.feedback_id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                        <span className="cx-avatar" style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}>
                          {initials(it.student_name)}
                        </span>
                        <div>
                          <div style={{ fontWeight: 600 }}>{it.student_name}</div>
                          <div style={{ fontSize: 11, color: 'var(--muted)' }}>{it.group_name}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className="cx-badge">
                        {it.source === 'form_upload' ? 'Form' : it.source === 'auto_chat' ? 'Chat' : 'Tay'}
                      </span>
                    </td>
                    <td style={{ fontWeight: 600 }}>{it.rating != null ? `${it.rating} ★` : '—'}</td>
                    <td>
                      <div style={{ fontSize: 12, fontWeight: 500 }}>{it.category}</div>
                      <div style={{ marginTop: 4 }}>
                        <span className={`cx-badge ${it.sentiment === 'positive' ? 'green' : it.sentiment === 'negative' ? 'rose' : ''}`}>
                          <span className="cx-badge-dot" />
                          {it.sentiment === 'positive' ? 'Tích cực' : it.sentiment === 'negative' ? 'Tiêu cực' : 'Trung tính'}
                        </span>
                      </div>
                    </td>
                    <td style={{ minWidth: 220 }}>
                      <div>{it.student_feedback}</div>
                      {it.student_question && <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>Chủ đề: {it.student_question}</div>}
                      {it.teacher_note && <div style={{ fontSize: 11, color: 'var(--primary)', marginTop: 3 }}>GV: {it.teacher_note}</div>}
                    </td>
                    <td>
                      <span
                        className={`cx-badge ${
                          it.stage === 'teacher_fixed_qa'
                            ? 'green'
                            : it.stage === 'escalated_to_ai'
                            ? 'rose'
                            : it.stage === 'ai_resolved'
                            ? 'blue'
                            : 'amber'
                        }`}
                      >
                        <span className="cx-badge-dot" />
                        {it.stage === 'pending_teacher'
                          ? 'Chờ GV xem'
                          : it.stage === 'teacher_fixed_qa'
                          ? 'TH1 • Tự sửa'
                          : it.stage === 'escalated_to_ai'
                          ? 'TH2 • Gửi AI'
                          : 'Đã xử lý'}
                      </span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => {
                            setReviewing(it);
                            setReviewOutcome(it.stage === 'escalated_to_ai' ? 'escalated_to_ai' : 'teacher_fixed_qa');
                            setUpdatedAnswer(it.bot_answer || '');
                            setTeacherNote(it.teacher_note || '');
                          }}
                          className="cx-btn cx-btn-secondary cx-btn-sm"
                        >
                          Phân loại
                        </button>
                        <button type="button" onClick={() => handleDelete(it.feedback_id)} className="cx-btn cx-btn-danger cx-btn-sm">
                          Xóa
                        </button>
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
