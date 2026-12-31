'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { IconDownload, IconPlus, IconSearch, IconUpload } from '../../components/Icons';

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
  { id: 'course-general', label: 'Chung toàn APA' },
  { id: 'course-autocad', label: 'AutoCAD' },
  { id: 'course-photoshop', label: 'Photoshop' },
  { id: 'course-sketchup', label: 'SketchUp' },
  { id: 'course-revit', label: 'Revit' },
  { id: 'course-3dsmax', label: '3dsMax' },
  { id: 'course-blender', label: 'Blender' },
  { id: 'course-plugin', label: 'Plugin APA' },
];

const COURSE_PATTERNS: Record<string, RegExp> = {
  'course-autocad': /\b(autocad|cad)\b/i,
  'course-photoshop': /\b(photoshop|pts)\b/i,
  'course-sketchup': /\bsketchup\b/i,
  'course-revit': /\brevit\b/i,
  'course-3dsmax': /\b(3dsmax|3ds\s*max|corona)\b/i,
  'course-blender': /\bblender\b/i,
  'course-plugin': /\b(plugin|add-?on)\b/i,
};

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
      if (filterCourse !== 'all') {
        const directMatch = it.course_id === filterCourse;
        const pattern = COURSE_PATTERNS[filterCourse];
        const topicOrQuestionMatch = pattern
          ? pattern.test(`${it.topic || ''} ${it.question || ''}`)
          : false;
        if (!directMatch && !topicOrQuestionMatch) return false;
      }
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
        const imgNote = json.extracted_image_count ? ` (kèm ${json.extracted_image_count} ảnh cột E)` : '';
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
    await fetch(`/api/qa/image?id=${encodeURIComponent(docId)}&filename=${encodeURIComponent(key)}`, { method: 'DELETE' });
    await load();
  }

  async function handleDelete(docId: string) {
    await fetch(`/api/qa?id=${encodeURIComponent(docId)}`, { method: 'DELETE' });
    setNotice('Đã xóa mục Q&A.');
    await load();
  }

  return (
    <main className="cx-page">
      <div className="cx-page-header">
        <h1 className="cx-h1">Kho Tri Thức Q&amp;A</h1>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <a href="/api/qa/upload" download="Mau_Import_QA_APA.xlsx" className="cx-btn cx-btn-secondary">
            <IconDownload size={14} /> Excel mẫu
          </a>
          <button type="button" onClick={() => setMode(mode === 'single' ? 'none' : 'single')} className="cx-btn cx-btn-secondary">
            <IconPlus size={14} /> Thêm 1 câu
          </button>
          <button type="button" onClick={() => setMode(mode === 'bulk' ? 'none' : 'bulk')} className="cx-btn cx-btn-secondary">
            Dán hàng loạt
          </button>
          <label className="cx-btn cx-btn-primary">
            <IconUpload size={14} /> Tải lên Excel (.xlsx)
            <input type="file" accept=".xlsx,.csv,.txt,.tsv" onChange={handleUploadExcel} style={{ display: 'none' }} />
          </label>
        </div>
      </div>

      {/* Config Row */}
      <section className="cx-grid-2" style={{ marginBottom: 16 }}>
        <div className="cx-card">
          <div className="cx-eyebrow" style={{ marginBottom: 8 }}>Bộ môn mặc định khi nạp</div>
          <select value={courseId} onChange={(e) => setCourseId(e.target.value)} className="cx-input">
            {COURSE_OPTIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </div>
        <div className="cx-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span className="cx-eyebrow">Ngưỡng khớp tự trả lời</span>
            <span className="cx-badge violet">{threshold}%</span>
          </div>
          <input
            type="range"
            min={70}
            max={95}
            step={1}
            value={threshold}
            onChange={(e) => saveThreshold(Number(e.target.value))}
            style={{ width: '100%', accentColor: '#7a67dc', marginTop: 6 }}
          />
        </div>
      </section>

      {notice && <div className="cx-notice">{notice}</div>}

      {mode === 'single' && (
        <section className="cx-card" style={{ marginBottom: 16 }}>
          <h2 className="cx-h2" style={{ marginBottom: 12 }}>Thêm 1 cặp Q&amp;A</h2>
          <div style={{ display: 'grid', gap: 10 }}>
            <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Chủ đề" className="cx-input" />
            <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Câu hỏi mẫu" className="cx-input" />
            <textarea rows={3} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Câu trả lời chuẩn" className="cx-input" />
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <label className="cx-btn cx-btn-secondary cx-btn-sm">
                <IconUpload size={12} /> Chọn ảnh (Cột E)
                <input type="file" accept="image/*" onChange={(e) => setSingleImageFile(e.target.files?.[0] ?? null)} style={{ display: 'none' }} />
              </label>
              {singleImageFile && <span className="cx-badge green">{singleImageFile.name}</span>}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" onClick={handleAddSingle} className="cx-btn cx-btn-primary">Lưu</button>
              <button type="button" onClick={() => setMode('none')} className="cx-btn cx-btn-secondary">Đóng</button>
            </div>
          </div>
        </section>
      )}

      {mode === 'bulk' && (
        <section className="cx-card" style={{ marginBottom: 16 }}>
          <h2 className="cx-h2" style={{ marginBottom: 12 }}>Dán hàng loạt</h2>
          <textarea
            rows={5}
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={'Câu hỏi 1 | Câu trả lời 1 | Chủ đề\nCâu hỏi 2 | Câu trả lời 2 | Chủ đề'}
            className="cx-input"
            style={{ fontFamily: 'monospace', marginBottom: 10 }}
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={handleBulkImport} className="cx-btn cx-btn-primary">Nhập hàng loạt</button>
            <button type="button" onClick={() => setMode('none')} className="cx-btn cx-btn-secondary">Đóng</button>
          </div>
        </section>
      )}

      {editingDoc && (
        <section className="cx-card" style={{ marginBottom: 16, borderColor: 'var(--primary-border)', background: 'var(--surface-alt)' }}>
          <h2 className="cx-h2" style={{ marginBottom: 12 }}>Chỉnh sửa Q&amp;A</h2>
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '210px 1fr', gap: 10 }}>
              <select value={editingDoc.course_id} onChange={(e) => setEditingDoc({ ...editingDoc, course_id: e.target.value })} className="cx-input">
                {COURSE_OPTIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
              <input value={editingDoc.topic} onChange={(e) => setEditingDoc({ ...editingDoc, topic: e.target.value })} placeholder="Chủ đề" className="cx-input" />
            </div>
            <input value={editingDoc.question} onChange={(e) => setEditingDoc({ ...editingDoc, question: e.target.value })} className="cx-input" />
            <textarea rows={3} value={editingDoc.answer} onChange={(e) => setEditingDoc({ ...editingDoc, answer: e.target.value })} className="cx-input" />
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" onClick={handleSaveEdit} className="cx-btn cx-btn-primary">Lưu thay đổi</button>
              <button type="button" onClick={() => setEditingDoc(null)} className="cx-btn cx-btn-secondary">Hủy</button>
            </div>
          </div>
        </section>
      )}

      {/* Cognexa Data Table Card */}
      <section className="cx-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '14px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h2 className="cx-h2">Danh sách Q&amp;A</h2>
            <span className="cx-tab-count">{filtered.length}/{items.length}</span>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ position: 'relative', width: 220 }}>
              <span style={{ position: 'absolute', left: 10, top: 10, color: 'var(--muted)', display: 'inline-flex' }}>
                <IconSearch size={14} />
              </span>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm kiếm..."
                className="cx-input"
                style={{ paddingLeft: 30 }}
              />
            </div>
            <select value={filterCourse} onChange={(e) => setFilterCourse(e.target.value)} className="cx-input" style={{ width: 175 }}>
              <option value="all">Tất cả bộ môn</option>
              {COURSE_OPTIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div style={{ padding: '20px', fontSize: 13, color: 'var(--muted)', borderTop: '1px solid var(--border)' }}>Chưa có dữ liệu.</div>
        ) : (
          <div className="cx-table-wrap">
            <table className="cx-table">
              <thead>
                <tr>
                  <th style={{ width: 46 }}>STT</th>
                  <th>Câu hỏi (B)</th>
                  <th>Câu trả lời (C)</th>
                  <th style={{ width: 140 }}>Chủ đề (D)</th>
                  <th style={{ width: 155 }}>Hình ảnh (E)</th>
                  <th style={{ width: 115 }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((it, idx) => (
                  <tr key={it.document_id}>
                    <td style={{ color: 'var(--muted)' }}>{idx + 1}</td>
                    <td style={{ fontWeight: 500, minWidth: 190 }}>{it.question}</td>
                    <td style={{ color: 'var(--secondary)', whiteSpace: 'pre-wrap', minWidth: 240 }}>{it.answer}</td>
                    <td>
                      <span className="cx-badge violet">{it.topic}</span>
                      <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                        {COURSE_OPTIONS.find((c) => c.id === it.course_id)?.label ?? it.course_id}
                      </div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        {(it.images ?? []).map((im, iIdx) => (
                          <div key={iIdx} style={{ position: 'relative', display: 'inline-block' }}>
                            <img
                              src={im.url}
                              alt="Q&A"
                              onClick={() => setPreviewUrl(im.url)}
                              style={{ width: 42, height: 42, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--border)', cursor: 'pointer' }}
                            />
                            <button
                              type="button"
                              onClick={() => handleRemoveRowImage(it.document_id, im)}
                              style={{
                                position: 'absolute',
                                top: -5,
                                right: -5,
                                width: 16,
                                height: 16,
                                borderRadius: 99,
                                border: 'none',
                                background: 'var(--rose)',
                                color: '#fff',
                                fontSize: 10,
                                cursor: 'pointer',
                                padding: 0,
                              }}
                            >
                              ×
                            </button>
                          </div>
                        ))}
                        <label className="cx-btn cx-btn-secondary cx-btn-sm">
                          + Ảnh
                          <input type="file" accept="image/*" onChange={(e) => handleAttachRowImage(it.document_id, e)} style={{ display: 'none' }} />
                        </label>
                      </div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button type="button" onClick={() => setEditingDoc(it)} className="cx-btn cx-btn-secondary cx-btn-sm">Sửa</button>
                        <button type="button" onClick={() => handleDelete(it.document_id)} className="cx-btn cx-btn-danger cx-btn-sm">Xóa</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {previewUrl && (
        <div
          onClick={() => setPreviewUrl(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(18, 18, 30, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 100,
            padding: 20,
          }}
        >
          <img src={previewUrl} alt="Preview" style={{ maxWidth: '90vw', maxHeight: '85vh', borderRadius: 10, background: '#fff' }} />
        </div>
      )}
    </main>
  );
}
