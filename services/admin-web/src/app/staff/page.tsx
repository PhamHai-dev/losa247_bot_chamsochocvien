'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { IconPlus } from '../../components/Icons';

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

function initials(name: string): string {
  const parts = (name || 'GV').trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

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
    const t = setInterval(load, 6000);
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
      setNotice(editingId ? `Đã cập nhật "${name.trim()}".` : `Đã thêm "${name.trim()}" (${role}).`);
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
      setNotice(`Đã xóa "${st.name}".`);
      await load();
    }
  }

  return (
    <main className="cx-page">
      <div className="cx-page-header">
        <h1 className="cx-h1">Đội ngũ GV / TG / CTV</h1>
        <span className="cx-badge violet">
          <span className="cx-badge-dot" />
          {staff.length} nhân sự
        </span>
      </div>

      {notice && <div className="cx-notice">{notice}</div>}

      {/* Add / Edit Card */}
      <section className="cx-card" style={{ marginBottom: 16 }}>
        <h2 className="cx-h2" style={{ marginBottom: 12 }}>
          {editingId ? 'Chỉnh sửa nhân sự' : 'Thêm nhân sự'}
        </h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <select value={platform} onChange={(e) => setPlatform(e.target.value as 'zalo' | 'facebook')} className="cx-input" style={{ width: 135 }}>
            <option value="zalo">Zalo</option>
            <option value="facebook">Facebook</option>
          </select>
          <input value={uid} onChange={(e) => setUid(e.target.value)} placeholder="UID tài khoản..." className="cx-input" style={{ flex: 1, minWidth: 180 }} />
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Họ tên GV / TG / CTV..." className="cx-input" style={{ flex: 1, minWidth: 180 }} />
          <select value={role} onChange={(e) => setRole(e.target.value)} className="cx-input" style={{ width: 145 }}>
            <option value="Giảng viên">Giảng viên</option>
            <option value="Trợ giảng">Trợ giảng</option>
            <option value="CTV">CTV</option>
          </select>
          <button type="button" onClick={handleSave} className="cx-btn cx-btn-primary">
            <IconPlus size={14} /> {editingId ? 'Lưu sửa' : 'Thêm'}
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
              className="cx-btn cx-btn-secondary"
            >
              Hủy
            </button>
          )}
        </div>

        {recentSenders.length > 0 && (
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
            <div className="cx-eyebrow" style={{ marginBottom: 8 }}>Người vừa nhắn gần đây</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {recentSenders.slice(0, 14).map((rs) => (
                <button
                  key={`${rs.platform}:${rs.external_user_id}`}
                  type="button"
                  onClick={() => {
                    setEditingId(null);
                    setPlatform(rs.platform);
                    setUid(rs.external_user_id);
                    setName(rs.name);
                  }}
                  className="cx-btn cx-btn-secondary cx-btn-sm"
                >
                  + [{rs.platform === 'zalo' ? 'Zalo' : 'FB'}] {rs.name} ({rs.external_user_id})
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Staff Table */}
      <section className="cx-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '14px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h2 className="cx-h2">Danh sách nhân sự</h2>
            <span className="cx-tab-count">{filtered.length}</span>
          </div>
          <select value={filterPlatform} onChange={(e) => setFilterPlatform(e.target.value as any)} className="cx-input" style={{ width: 165 }}>
            <option value="all">Tất cả nền tảng</option>
            <option value="zalo">Chỉ Zalo</option>
            <option value="facebook">Chỉ Facebook</option>
          </select>
        </div>

        {filtered.length === 0 ? (
          <div style={{ padding: '20px', fontSize: 13, color: 'var(--muted)', borderTop: '1px solid var(--border)' }}>Chưa có nhân sự nào.</div>
        ) : (
          <div className="cx-table-wrap">
            <table className="cx-table">
              <thead>
                <tr>
                  <th>Họ tên</th>
                  <th style={{ width: 130 }}>Nền tảng</th>
                  <th style={{ width: 130 }}>Vai trò</th>
                  <th>UID tài khoản</th>
                  <th style={{ width: 135 }}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((st) => (
                  <tr key={st.staff_id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span
                          className="cx-avatar"
                          style={{
                            background: st.platform === 'zalo' ? 'var(--blue-soft)' : 'var(--primary-soft)',
                            color: st.platform === 'zalo' ? 'var(--blue)' : 'var(--primary)',
                          }}
                        >
                          {initials(st.name)}
                        </span>
                        <span style={{ fontWeight: 600 }}>{st.name}</span>
                      </div>
                    </td>
                    <td>
                      <span className={`cx-badge ${st.platform === 'zalo' ? 'blue' : 'violet'}`}>
                        <span className="cx-badge-dot" />
                        {st.platform === 'zalo' ? 'Zalo' : 'Facebook'}
                      </span>
                    </td>
                    <td>
                      <span className="cx-badge">{st.role}</span>
                    </td>
                    <td style={{ fontFamily: 'monospace', fontSize: 12, color: 'var(--secondary)' }}>{st.external_user_id}</td>
                    <td>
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
                          className="cx-btn cx-btn-secondary cx-btn-sm"
                        >
                          Sửa
                        </button>
                        <button type="button" onClick={() => handleDelete(st)} className="cx-btn cx-btn-danger cx-btn-sm">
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
