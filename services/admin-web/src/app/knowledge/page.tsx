'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

type QAImage = {
  filename?: string | null;
  path?: string | null;
  url: string;
};

type QAItem = {
  document_id: string;
  course_id: string;
  type: string;
  topic: string;
  question: string;
  answer: string;
  images?: QAImage[];
};

const COURSE_OPTIONS = [
  { id: 'course-general', label: 'Chung toàn APA (mọi nhóm)' },
  { id: 'course-autocad', label: 'AutoCAD' },
  { id: 'course-photoshop', label: 'Photoshop' },
  { id: 'course-sketchup', label: 'SketchUp' },
  { id: 'course-revit', label: 'Revit' },
  { id: 'course-3dsmax', label: '3dsMax' },
  { id: 'course-blender', label: 'Blender' },
  { id: 'course-plugin', label: 'Plugin APA' },
];

export default function KnowledgePage() {
  const [items, setItems] = useState<QAItem[]>([]);
  const [threshold, setThreshold] = useState(80);
  const [mode, setMode] = useState<'none' | 'single' | 'bulk'>('none');
  const [courseId, setCourseId] = useState('course-general');
  const [topic, setTopic] = useState('Chung');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [singleImageFile, setSingleImageFile] = useState<File | null>(null);
  const [bulkText, setBulkText] = useState('');
  const [filterCourse, setFilterCourse] = useState('all');
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState('');
  const [editingDoc, setEditingDoc] = useState<QAItem | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/qa', { cache: 'no-store' });
      const json = await res.json();
      setItems(Array.isArray(json.items) ? json.items : []);
      if (typeof json.threshold === 'number') setThreshold(json.threshold);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (filterCourse !== 'all' && it.course_id !== filterCourse) return false;
      if (!q) return true;
      return (
        it.question.toLowerCase().includes(q) ||
        it.answer.toLowerCase().includes(q) ||
        it.topic.toLowerCase().includes(q)
      );
    });
  }, [items, filterCourse, search]);

  async function saveThreshold(val: number) {
    setThreshold(val);
    await fetch('/api/qa', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set_threshold', threshold: val }),
    });
    setNotice(`Đã cập nhật ngưỡng khớp: ≥ ${val}%.`);
  }

  async function handleAddSingle() {
    if (!question.trim() || !answer.trim()) {
      setNotice('Vui lòng nhập đầy đủ Câu hỏi và Câu trả lời.');
      return;
    }
    const res = await fetch('/api/qa', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        course_id: courseId,
        topic: topic.trim() || 'Chung',
        question: question.trim(),
        answer: answer.trim(),
      }),
    });
    const created = await res.json();
    if (res.ok) {
      if (singleImageFile && created?.document_id) {
        const fd = new FormData();
        fd.append('document_id', created.document_id);
        fd.append('file', singleImageFile);
        await fetch('/api/qa/image', { method: 'POST', body: fd });
      }
      setQuestion('');
      setAnswer('');
      setSingleImageFile(null);
      setNotice('Đã thêm cặp Q&A mới.');
      await load();
    }
  }

  async function handleSaveEdit() {
    if (!editingDoc) return;
    const res = await fetch('/api/qa', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        document_id: editingDoc.document_id,
        course_id: editingDoc.course_id,
        topic: editingDoc.topic,
        question: editingDoc.question,
        answer: editingDoc.answer,
      }),
    });
    if (res.ok) {
      setEditingDoc(null);
      setNotice('Đã lưu chỉnh sửa Q&A.');
      await load();
    }
  }

  async function handleBulkImport() {
    if (!bulkText.trim()) return;
    const res = await fetch('/api/qa', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'bulk', course_id: courseId, raw_text: bulkText }),
    });
    const json = await res.json();
    if (res.ok) {
      setBulkText('');
      setMode('none');
      setNotice(`Đã nạp ${json.imported_count} cặp Q&A.`);
      await load();
    } else {
      setNotice(`Lỗi: ${json.detail ?? 'Không đọc được dữ liệu'}`);
    }
  }

  async function handleUploadExcel(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.xlsx')) {
      setNotice(`Đang nhập "${file.name}"...`);
      const fd = new FormData();
      fd.append('file', file);
      fd.append('course_id', courseId);
      const res = await fetch('/api/qa/upload', { method: 'POST', body: fd });
      const json = await res.json();
      if (res.ok) {
        const imgNote = json.extracted_image_count ? ` (kèm ${json.extracted_image_count} ảnh từ cột E)` : '';
        setNotice(`Đã nạp ${json.imported_count} câu hỏi từ "${file.name}"${imgNote}!`);
        await load();
      } else {
        setNotice(`Lỗi nhập Excel: ${json.detail ?? 'Sai cấu trúc file'}`);
      }
      e.target.value = '';
      return;
    }
    setBulkText(await file.text());
    setMode('bulk');
    e.target.value = '';
  }

  async function handleAttachRowImage(docId: string, e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('document_id', docId);
    fd.append('file', file);
    const res = await fetch('/api/qa/image', { method: 'POST', body: fd });
    if (res.ok) {
      setNotice(`Đã đính kèm ảnh "${file.name}".`);
      await load();
    }
    e.target.value = '';
  }

  async function handleRemoveRowImage(docId: string, img: QAImage) {
    const key = img.filename || img.url;
    await fetch(`/api/qa/image?id=${encodeURIComponent(docId)}&filename=${encodeURIComponent(key)}`, {
      method: 'DELETE',
    });
    await load();
  }

  async function handleDelete(docId: string) {
    await fetch(`/api/qa?id=${encodeURIComponent(docId)}`, { method: 'DELETE' });
    setNotice('Đã xóa mục Q&A.');
    await load();
  }

  return (
    <main style={{ maxWidth: 1180, margin: '0 auto', padding: '24px 28px', boxSizing: 'border-box' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 18 }}>
        <h1 style={{ margin: 0, fontSize: 22, color: '#0f2942' }}>Kho Tri Thức Q&amp;A</h1>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <label style={{ ...primaryBtn, background: '#0f766e', display: 'inline-block' }}>
            📤 Tải lên Excel (.xlsx)
            <input type="file" accept=".xlsx,.csv,.txt,.tsv" onChange={handleUploadExcel} style={{ display: 'none' }} />
          </label>
          <a href="/api/qa/upload" download="Mau_Import_QA_APA.xlsx" style={{ ...secBtn, textDecoration: 'none' }}>
            📥 Tải Excel mẫu (A–E)
          </a>
          <button type="button" onClick={() => setMode(mode === 'single' ? 'none' : 'single')} style={secBtn}>
            + Thêm 1 câu
          </button>
          <button type="button" onClick={() => setMode(mode === 'bulk' ? 'none' : 'bulk')} style={secBtn}>
            + Dán hàng loạt
          </button>
        </div>
      </header>

      <section style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 14, marginBottom: 16 }}>
        <div style={card}>
          <div style={label}>BỘ MÔN MẶC ĐỊNH KHI NẠP</div>
          <select value={courseId} onChange={(e) => setCourseId(e.target.value)} style={{ ...input, marginTop: 8 }}>
            {COURSE_OPTIONS.map((c) => (
              <option key={c.id} value={c.id}>{c.label}</option>
            ))}
          </select>
        </div>
        <div style={card}>
          <div style={label}>NGƯỠNG KHỚP TỰ TRẢ LỜI ({threshold}%)</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10 }}>
            <input
              type="range"
              min={70}
              max={95}
              step={1}
              value={threshold}
              onChange={(e) => saveThreshold(Number(e.target.value))}
              style={{ flex: 1 }}
            />
            <span style={{ fontWeight: 800, fontSize: 16, color: '#0f2942', width: 48 }}>{threshold}%</span>
          </div>
        </div>
      </section>

      {notice && (
        <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e3a8a', padding: '10px 14px', borderRadius: 8, marginBottom: 14, fontSize: 13, fontWeight: 600 }}>
          {notice}
        </div>
      )}

      {mode === 'single' && (
        <section style={{ ...card, marginBottom: 16 }}>
          <h3 style={{ marginTop: 0, fontSize: 15, color: '#0f2942' }}>Thêm 1 cặp Q&amp;A</h3>
          <div style={{ display: 'grid', gap: 10 }}>
            <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Chủ đề" style={input} />
            <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Câu hỏi mẫu" style={input} />
            <textarea rows={3} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Câu trả lời chuẩn" style={input} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <label style={{ ...secBtn, display: 'inline-block' }}>
                🖼️ Chọn ảnh hướng dẫn (Cột E)
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => setSingleImageFile(e.target.files?.[0] ?? null)}
                  style={{ display: 'none' }}
                />
              </label>
              {singleImageFile && <span style={{ fontSize: 12, color: '#15803d', fontWeight: 600 }}>{singleImageFile.name}</span>}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" onClick={handleAddSingle} style={primaryBtn}>Lưu</button>
              <button type="button" onClick={() => setMode('none')} style={secBtn}>Đóng</button>
            </div>
          </div>
        </section>
      )}

      {mode === 'bulk' && (
        <section style={{ ...card, marginBottom: 16 }}>
          <h3 style={{ marginTop: 0, fontSize: 15, color: '#0f2942' }}>Dán hàng loạt</h3>
          <textarea
            rows={5}
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={'Câu hỏi 1 | Câu trả lời 1 | Chủ đề\nCâu hỏi 2 | Câu trả lời 2 | Chủ đề'}
            style={{ ...input, fontFamily: 'monospace', marginBottom: 10 }}
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={handleBulkImport} style={primaryBtn}>Nhập hàng loạt</button>
            <button type="button" onClick={() => setMode('none')} style={secBtn}>Đóng</button>
          </div>
        </section>
      )}

      {/* Inline Edit Drawer */}
      {editingDoc && (
        <section style={{ ...card, marginBottom: 16, borderColor: '#93c5fd', background: '#f8fafc' }}>
          <h3 style={{ marginTop: 0, fontSize: 15, color: '#0f2942' }}>Chỉnh sửa Q&amp;A</h3>
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '220px 1fr', gap: 10 }}>
              <select
                value={editingDoc.course_id}
                onChange={(e) => setEditingDoc({ ...editingDoc, course_id: e.target.value })}
                style={input}
              >
                {COURSE_OPTIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
              <input
                value={editingDoc.topic}
                onChange={(e) => setEditingDoc({ ...editingDoc, topic: e.target.value })}
                placeholder="Chủ đề"
                style={input}
              />
            </div>
            <input
              value={editingDoc.question}
              onChange={(e) => setEditingDoc({ ...editingDoc, question: e.target.value })}
              style={input}
            />
            <textarea
              rows={3}
              value={editingDoc.answer}
              onChange={(e) => setEditingDoc({ ...editingDoc, answer: e.target.value })}
              style={input}
            />
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" onClick={handleSaveEdit} style={primaryBtn}>Lưu thay đổi</button>
              <button type="button" onClick={() => setEditingDoc(null)} style={secBtn}>Hủy</button>
            </div>
          </div>
        </section>
      )}

      {/* Q&A Table (Columns A–E) */}
      <section style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 15, color: '#0f2942' }}>
            Danh sách Q&amp;A ({filtered.length}/{items.length})
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <select value={filterCourse} onChange={(e) => setFilterCourse(e.target.value)} style={{ ...input, width: 190 }}>
              <option value="all">Tất cả bộ môn</option>
              {COURSE_OPTIONS.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm kiếm..."
              style={{ ...input, width: 220 }}
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <p style={{ fontSize: 13, color: '#64748b', margin: '8px 0' }}>Chưa có dữ liệu.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', textAlign: 'left' }}>
                  <th style={{ ...th, width: 46 }}>STT</th>
                  <th style={th}>Câu hỏi (B)</th>
                  <th style={th}>Câu trả lời (C)</th>
                  <th style={{ ...th, width: 130 }}>Chủ đề (D)</th>
                  <th style={{ ...th, width: 155 }}>Hình ảnh (E)</th>
                  <th style={{ ...th, width: 105 }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((it, idx) => (
                  <tr key={it.document_id} style={{ borderBottom: '1px solid #f1f5f9', verticalAlign: 'top' }}>
                    <td style={td}>{idx + 1}</td>
                    <td style={{ ...td, fontWeight: 600, color: '#0f172a', minWidth: 190 }}>{it.question}</td>
                    <td style={{ ...td, color: '#334155', whiteSpace: 'pre-wrap', minWidth: 240 }}>{it.answer}</td>
                    <td style={td}>
                      <div style={{ fontWeight: 700, color: '#0f2942', fontSize: 12 }}>{it.topic}</div>
                      <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                        {COURSE_OPTIONS.find((c) => c.id === it.course_id)?.label ?? it.course_id}
                      </div>
                    </td>
                    <td style={td}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        {(it.images ?? []).map((im, iIdx) => (
                          <div key={iIdx} style={{ position: 'relative', display: 'inline-block' }}>
                            <img
                              src={im.url}
                              alt="Q&A"
                              onClick={() => setPreviewUrl(im.url)}
                              style={{
                                width: 46,
                                height: 46,
                                objectFit: 'cover',
                                borderRadius: 6,
                                border: '1px solid #cbd5e1',
                                cursor: 'pointer',
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => handleRemoveRowImage(it.document_id, im)}
                              title="Xóa ảnh"
                              style={{
                                position: 'absolute',
                                top: -5,
                                right: -5,
                                width: 16,
                                height: 16,
                                borderRadius: 99,
                                border: 'none',
                                background: '#dc2626',
                                color: '#fff',
                                fontSize: 10,
                                cursor: 'pointer',
                                lineHeight: '16px',
                                padding: 0,
                              }}
                            >
                              ×
                            </button>
                          </div>
                        ))}
                        <label style={miniBtn}>
                          + Ảnh
                          <input
                            type="file"
                            accept="image/*"
                            onChange={(e) => handleAttachRowImage(it.document_id, e)}
                            style={{ display: 'none' }}
                          />
                        </label>
                      </div>
                    </td>
                    <td style={td}>
                      <div style={{ display: 'flex', gap: 5 }}>
                        <button type="button" onClick={() => setEditingDoc(it)} style={miniBtn}>Sửa</button>
                        <button type="button" onClick={() => handleDelete(it.document_id)} style={delBtn}>Xóa</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Lightbox Image Preview */}
      {previewUrl && (
        <div
          onClick={() => setPreviewUrl(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 100,
            padding: 20,
          }}
        >
          <img
            src={previewUrl}
            alt="Preview"
            style={{ maxWidth: '90vw', maxHeight: '85vh', borderRadius: 10, background: '#fff' }}
          />
        </div>
      )}
    </main>
  );
}

const card: React.CSSProperties = { background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 10, padding: 16, minWidth: 0 };
const label: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: '#64748b', letterSpacing: '0.04em' };
const input: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 7, border: '1px solid #cbd5e1', fontSize: 13, background: '#ffffff' };
const primaryBtn: React.CSSProperties = { padding: '8px 14px', borderRadius: 7, border: 'none', background: '#0f2942', color: '#ffffff', fontWeight: 700, fontSize: 13, cursor: 'pointer' };
const secBtn: React.CSSProperties = { padding: '8px 12px', borderRadius: 7, border: '1px solid #cbd5e1', background: '#ffffff', color: '#0f172a', fontWeight: 600, fontSize: 13, cursor: 'pointer' };
const miniBtn: React.CSSProperties = { padding: '4px 8px', borderRadius: 6, border: '1px solid #cbd5e1', background: '#f8fafc', color: '#0f172a', fontSize: 11, fontWeight: 600, cursor: 'pointer', display: 'inline-block' };
const delBtn: React.CSSProperties = { padding: '4px 8px', borderRadius: 6, border: '1px solid #fecaca', background: '#fee2e2', color: '#991b1b', fontSize: 11, fontWeight: 600, cursor: 'pointer' };
const th: React.CSSProperties = { padding: '10px 8px', fontSize: 12, fontWeight: 700, color: '#475569' };
const td: React.CSSProperties = { padding: '10px 8px' };
