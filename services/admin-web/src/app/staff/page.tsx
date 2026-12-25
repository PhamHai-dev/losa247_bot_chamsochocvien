'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

type StaffMember = {
  staff_id: string;
  platform: 'zalo' | 'facebook';
  external_user_id: string;
  name: string;
  role: string;
  created_at?: string;
};

type RecentSender = {
  platform: 'zalo' | 'facebook';
  external_user_id: string;
  name: string;
  group_label?: string;
  seen_at?: string;
};

export default function StaffPage() {
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [recentSenders, setRecentSenders] = useState<RecentSender[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [platform, setPlatform] = useState<'zalo' | 'facebook'>('zalo');
  const [uid, setUid] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState('Giảng viên');
  const [filterPlatform, setFilterPlatform] = useState<'all' | 'zalo' | 'facebook'>('all');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/channels', { cache: 'no-store' });
      const json = await res.json();
      setStaff(Array.isArray(json.staff) ? json.staff : []);
      setRecentSenders(Array.isArray(json.recent_senders) ? json.recent_senders : []);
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
    if (filterPlatform === 'all') return staff;
    return staff.filter((s) => s.platform === filterPlatform);
  }, [staff, filterPlatform]);

  async function handleSave() {
    if (!uid.trim() || !name.trim()) {
      setNotice('Vui lòng nhập đầy đủ UID tài khoản và Họ tên.');
      return;
    }
    const res = await fetch('/api/channels', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'save_staff',
        staff_id: editingId,
        platform,
        external_user_id: uid.trim(),
        name: name.trim(),
        role,
      }),
    });
    if (res.ok) {
      setNotice(editingId ? `Đã cập nhật "${name.trim()}".` : `Đã thêm "${name.trim()}" (${role}) vào danh sách!`);
      setEditingId(null);
      setUid('');
      setName('');
      setRole('Giảng viên');
      await load();
    } else {
      const err = await res.json();
      setNotice(`Lỗi: ${err.detail ?? 'Không thể lưu'}`);
    }
  }

  async function handleDelete(st: StaffMember) {
    const res = await fetch('/api/channels', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete_staff', staff_id: st.staff_id }),
    });
    if (res.ok) {
      setNotice(`Đã xóa "${st.name}" khỏi danh sách bảo vệ.`);
      await load();
    }
  }

  return (
    <main style={{ maxWidth: 1180, margin: '0 auto', padding: '24px 28px' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 18 }}>
        <h1 style={{ margin: 0, fontSize: 22, color: '#0f2942' }}>Đội ngũ GV / TG / CTV</h1>
        <span style={{ fontSize: 12, fontWeight: 700, padding: '6px 12px', borderRadius: 99, background: '#eff6ff', color: '#1d4ed8' }}>
          {staff.length} nhân sự
        </span>
      </header>

      {notice && (
        <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e3a8a', padding: '10px 14px', borderRadius: 8, marginBottom: 14, fontSize: 13, fontWeight: 600 }}>
          {notice}
        </div>
      )}

      {/* Add / Edit Form Card */}
      <section style={{ ...card, marginBottom: 16 }}>
        <h2 style={{ margin: '0 0 12px', fontSize: 15, color: '#0f2942' }}>
          {editingId ? 'Chỉnh sửa thông tin nhân sự' : 'Thêm mới Giảng viên / Trợ giảng / CTV'}
        </h2>
        <div style={{ display: 'grid', gridTemplateColumns: '140px 1fr 1fr 150px auto', gap: 10, alignItems: 'center' }}>
          <select value={platform} onChange={(e) => setPlatform(e.target.value as 'zalo' | 'facebook')} style={input}>
            <option value="zalo">Zalo</option>
            <option value="facebook">Facebook</option>
          </select>
          <input value={uid} onChange={(e) => setUid(e.target.value)} placeholder="UID tài khoản Zalo / FB..." style={input} />
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Họ tên (VD: Thầy Nam - AutoCAD)" style={input} />
          <select value={role} onChange={(e) => setRole(e.target.value)} style={input}>
            <option value="Giảng viên">Giảng viên</option>
            <option value="Trợ giảng">Trợ giảng</option>
            <option value="CTV">CTV</option>
          </select>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" onClick={handleSave} style={primaryBtn}>
              {editingId ? 'Lưu sửa' : '+ Thêm'}
            </button>
            {editingId && (
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setUid('');
                  setName('');
                  setRole('Giảng viên');
                }}
                style={secBtn}
              >
                Hủy
              </button>
            )}
          </div>
        </div>

        {/* 1-click picker from recent senders */}
        {recentSenders.length > 0 && (
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #f1f5f9' }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#475569', marginBottom: 8 }}>
              Người vừa nhắn gần đây
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {recentSenders.slice(0, 15).map((rs) => (
                <button
                  key={`${rs.platform}:${rs.external_user_id}`}
                  type="button"
                  onClick={() => {
                    setEditingId(null);
                    setPlatform(rs.platform);
                    setUid(rs.external_user_id);
                    setName(rs.name);
                  }}
                  style={chipBtn}
                >
                  + [{rs.platform === 'zalo' ? 'Zalo' : 'FB'}] {rs.name} ({rs.external_user_id})
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Staff List Table */}
      <section style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h2 style={{ margin: 0, fontSize: 15, color: '#0f2942' }}>Danh sách nhân sự hiện tại ({filtered.length})</h2>
          <select value={filterPlatform} onChange={(e) => setFilterPlatform(e.target.value as any)} style={{ ...input, width: 170 }}>
            <option value="all">Tất cả nền tảng</option>
            <option value="zalo">Chỉ Zalo</option>
            <option value="facebook">Chỉ Facebook</option>
          </select>
        </div>

        {filtered.length === 0 ? (
          <p style={{ fontSize: 13, color: '#64748b', margin: '8px 0' }}>
            Chưa có nhân sự nào trong danh sách. Thêm mới ở khung phía trên để kích hoạt bảo vệ chống cướp lời.
          </p>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', textAlign: 'left' }}>
                <th style={th}>Họ tên</th>
                <th style={th}>Nền tảng</th>
                <th style={th}>Vai trò</th>
                <th style={th}>UID tài khoản</th>
                <th style={{ ...th, width: 140 }}>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((st) => (
                <tr key={st.staff_id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                  <td style={{ ...td, fontWeight: 700, color: '#0f172a' }}>{st.name}</td>
                  <td style={td}>
                    <span style={badge(st.platform === 'zalo' ? '#dbeafe' : '#e0e7ff', st.platform === 'zalo' ? '#1d4ed8' : '#3730a3')}>
                      {st.platform === 'zalo' ? 'Zalo' : 'Facebook'}
                    </span>
                  </td>
                  <td style={td}>
                    <span style={badge('#f1f5f9', '#334155')}>{st.role}</span>
                  </td>
                  <td style={{ ...td, fontFamily: 'monospace', color: '#475569' }}>{st.external_user_id}</td>
                  <td style={td}>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(st.staff_id);
                          setPlatform(st.platform);
                          setUid(st.external_user_id);
                          setName(st.name);
                          setRole(st.role);
                        }}
                        style={smallBtn}
                      >
                        Sửa
                      </button>
                      <button type="button" onClick={() => handleDelete(st)} style={delBtn}>
                        Xóa
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}

const card: React.CSSProperties = { background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 10, padding: 16 };
const input: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 7, border: '1px solid #cbd5e1', fontSize: 13, background: '#ffffff' };
const primaryBtn: React.CSSProperties = { padding: '8px 14px', borderRadius: 7, border: 'none', background: '#0f2942', color: '#ffffff', fontWeight: 700, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap' };
const secBtn: React.CSSProperties = { padding: '8px 12px', borderRadius: 7, border: '1px solid #cbd5e1', background: '#ffffff', color: '#0f172a', fontWeight: 600, fontSize: 13, cursor: 'pointer' };
const chipBtn: React.CSSProperties = { padding: '5px 9px', borderRadius: 6, border: '1px solid #cbd5e1', background: '#f8fafc', color: '#1e293b', fontSize: 12, cursor: 'pointer' };
const smallBtn: React.CSSProperties = { padding: '4px 10px', borderRadius: 6, border: '1px solid #cbd5e1', background: '#ffffff', color: '#0f172a', fontSize: 12, fontWeight: 600, cursor: 'pointer' };
const delBtn: React.CSSProperties = { padding: '4px 10px', borderRadius: 6, border: '1px solid #fecaca', background: '#fee2e2', color: '#991b1b', fontSize: 12, fontWeight: 600, cursor: 'pointer' };
const th: React.CSSProperties = { padding: '10px', fontSize: 12, fontWeight: 700, color: '#475569' };
const td: React.CSSProperties = { padding: '10px' };

function badge(bg: string, color: string): React.CSSProperties {
  return { fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 99, background: bg, color };
}
