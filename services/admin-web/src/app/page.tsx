'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

type OverviewData = {
  health: { status?: string; llm_configured?: boolean };
  responses: Array<{
    response_id: string;
    validation_status: string;
    match_score: number | null;
    threshold: number;
    understood_question: string;
    topic_relation?: string;
  }>;
  tickets: Array<{
    ticket_id: string;
    state: string;
    summary: string;
    assignee_id: string | null;
  }>;
  feedback?: { total_feedbacks?: number };
  qaCount: number;
  threshold: number;
  zaloLive: boolean;
  fbLive: boolean;
  activeGroupsCount: number;
  staffCount: number;
};

export default function OverviewPage() {
  const [data, setData] = useState<OverviewData | null>(null);

  const load = useCallback(async () => {
    try {
      const [sbRes, qaRes, chRes, fbRes] = await Promise.all([
        fetch('/api/sandbox', { cache: 'no-store' }),
        fetch('/api/qa', { cache: 'no-store' }),
        fetch('/api/channels', { cache: 'no-store' }),
        fetch('/api/feedback-loop', { cache: 'no-store' }),
      ]);
      const [sb, qa, ch, fb] = await Promise.all([sbRes.json(), qaRes.json(), chRes.json(), fbRes.json()]);
      const groups = Array.isArray(ch?.configured?.groups) ? ch.configured.groups : [];
      setData({
        health: sb?.health ?? {},
        responses: Array.isArray(sb?.responses) ? sb.responses : [],
        tickets: Array.isArray(sb?.tickets) ? sb.tickets : [],
        feedback: { total_feedbacks: fb?.stats?.total ?? 0 },
        qaCount: Array.isArray(qa?.items) ? qa.items.length : 0,
        threshold: typeof qa?.threshold === 'number' ? qa.threshold : 80,
        zaloLive: Boolean(ch?.zalo?.health?.live_connected),
        fbLive: Boolean(ch?.facebook?.health?.live_connected),
        activeGroupsCount: groups.filter((g: any) => g.enabled).length,
        staffCount: Array.isArray(ch?.staff) ? ch.staff.length : 0,
      });
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 6000);
    return () => clearInterval(t);
  }, [load]);

  const openTickets = (data?.tickets ?? []).filter((t) => t.state !== 'resolved').length;
  const totalResps = (data?.responses ?? []).length;
  const groundedCount = (data?.responses ?? []).filter((r) => r.validation_status === 'grounded').length;
  const autoRate = totalResps > 0 ? Math.round((groundedCount / totalResps) * 100) : 0;

  const modules = [
    {
      href: '/channels',
      title: '1. Kết nối Kênh & Nhóm',
      stat: `${data?.activeGroupsCount ?? 0} nhóm bật Bot`,
      badge: `${data?.zaloLive ? 'Zalo Live' : 'Zalo Off'} • ${data?.fbLive ? 'FB Live' : 'FB Off'}`,
    },
    {
      href: '/knowledge',
      title: '2. Kho Tri Thức Q&A',
      stat: `${data?.qaCount ?? 0} cặp Q&A`,
      badge: `Ngưỡng ${data?.threshold ?? 80}%`,
    },
    {
      href: '/staff',
      title: '3. Đội ngũ GV / TG / CTV',
      stat: `${data?.staffCount ?? 0} nhân sự`,
      badge: 'Bảo vệ GV/TG',
    },
    {
      href: '/tickets',
      title: '4. Phiếu CTV & Nhật ký AI',
      stat: `${openTickets} phiếu chờ`,
      badge: `${totalResps} log AI`,
    },
    {
      href: '/care',
      title: '5. Feedback Học viên',
      stat: `${data?.feedback?.total_feedbacks ?? 0} phản hồi`,
      badge: 'Form + Chat',
    },
  ];

  return (
    <main style={{ maxWidth: 1180, margin: '0 auto', padding: '24px 28px', boxSizing: 'border-box' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 20 }}>
        <h1 style={{ margin: 0, fontSize: 22, color: '#0f2942' }}>Tổng quan</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <Link href="/knowledge" style={primaryLink}>+ Nạp Q&amp;A Excel</Link>
          <Link href="/channels" style={secLink}>Quản lý Kênh</Link>
        </div>
      </header>

      {/* Top 4 KPI Cards */}
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14, marginBottom: 20 }}>
        <div style={kpiCard}>
          <div style={kpiLabel}>HỆ THỐNG &amp; AI</div>
          <div style={{ ...kpiVal, color: data?.health?.status === 'ok' ? '#15803d' : '#b45309' }}>
            {data?.health?.status === 'ok' ? 'Ổn định' : '...'}
          </div>
        </div>
        <div style={kpiCard}>
          <div style={kpiLabel}>KHO TRI THỨC Q&amp;A</div>
          <div style={kpiVal}>{data?.qaCount ?? 0} câu</div>
        </div>
        <div style={kpiCard}>
          <div style={kpiLabel}>TỈ LỆ AI TỰ TRẢ LỜI</div>
          <div style={kpiVal}>{autoRate}%</div>
        </div>
        <div style={kpiCard}>
          <div style={kpiLabel}>PHIẾU CTV ĐANG MỞ</div>
          <div style={{ ...kpiVal, color: openTickets > 0 ? '#dc2626' : '#0f2942' }}>{openTickets} phiếu</div>
        </div>
      </section>

      {/* 6 Compact Module Cards */}
      <section style={{ marginBottom: 20 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: '#64748b', marginBottom: 10, letterSpacing: '0.04em' }}>
          PHÂN HỆ CHỨC NĂNG
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 12 }}>
          {modules.map((m) => (
            <Link key={m.href} href={m.href} style={moduleCard}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <span style={{ fontWeight: 700, fontSize: 14, color: '#0f2942' }}>{m.title}</span>
                <span style={pillStyle}>{m.badge}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, fontWeight: 700, color: '#1d4ed8' }}>
                <span>{m.stat}</span>
                <span>Mở →</span>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* Bottom 2-Column Live Activity (minmax(0, 1fr) prevents right-overflow!) */}
      <section style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 16 }}>
        <div style={panelCard}>
          <div style={panelHeader}>
            <h2 style={{ margin: 0, fontSize: 15, color: '#0f2942' }}>Phản hồi AI gần nhất</h2>
            <Link href="/tickets" style={smallLink}>Xem tất cả →</Link>
          </div>
          {(data?.responses ?? []).length === 0 ? (
            <p style={emptyText}>Chưa có dữ liệu.</p>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {(data?.responses ?? []).slice(0, 5).map((r) => {
                const ok = r.validation_status === 'grounded';
                return (
                  <div key={r.response_id} style={rowItem}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 3 }}>
                      <span style={{ fontSize: 11, fontWeight: 700, color: ok ? '#15803d' : '#b45309' }}>
                        {ok ? '✓ TỰ TRẢ LỜI' : '↗ CHUYỂN CTV'} • {r.match_score ?? 0}%
                      </span>
                      {r.topic_relation && r.topic_relation !== 'no_history' && (
                        <span style={{ fontSize: 11, color: '#475569' }}>
                          {r.topic_relation === 'same_topic' ? 'Cùng chủ đề' : 'Chủ đề mới'}
                        </span>
                      )}
                    </div>
                    <div style={ellipsisText}>{r.understood_question || '—'}</div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div style={panelCard}>
          <div style={panelHeader}>
            <h2 style={{ margin: 0, fontSize: 15, color: '#0f2942' }}>Phiếu hỗ trợ CTV mới nhất</h2>
            <Link href="/tickets" style={smallLink}>Xem tất cả →</Link>
          </div>
          {(data?.tickets ?? []).length === 0 ? (
            <p style={emptyText}>Chưa có phiếu nào.</p>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {(data?.tickets ?? []).slice(0, 5).map((t) => (
                <div key={t.ticket_id} style={rowItem}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 3 }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: t.state === 'resolved' ? '#15803d' : '#dc2626' }}>
                      #{t.ticket_id.slice(0, 8)} • {t.state === 'resolved' ? 'ĐÃ XỬ LÝ' : 'ĐANG MỞ'}
                    </span>
                    <span style={{ fontSize: 11, color: '#64748b' }}>{t.assignee_id || 'CTV'}</span>
                  </div>
                  <div style={ellipsisText}>
                    {t.summary
                      .replace(/^\s*\[Khớp\s+\d+%\s*<\s*\d+%\]\s*/i, '')
                      .replace(/^Câu hỏi hiểu được:\s*/i, '')
                      .split(/\s*\|\s*|\r?\n/)[0]}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}

const kpiCard: React.CSSProperties = {
  background: '#ffffff',
  border: '1px solid #e2e8f0',
  borderRadius: 10,
  padding: '14px 16px',
  minWidth: 0,
};

const kpiLabel: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  color: '#64748b',
  letterSpacing: '0.04em',
};

const kpiVal: React.CSSProperties = {
  fontSize: 22,
  fontWeight: 800,
  color: '#0f2942',
  marginTop: 6,
};

const moduleCard: React.CSSProperties = {
  display: 'block',
  textDecoration: 'none',
  background: '#ffffff',
  border: '1px solid #e2e8f0',
  borderRadius: 10,
  padding: '14px 16px',
  color: 'inherit',
  minWidth: 0,
};

const pillStyle: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  padding: '3px 8px',
  borderRadius: 99,
  background: '#f1f5f9',
  color: '#334155',
  whiteSpace: 'nowrap',
};

const panelCard: React.CSSProperties = {
  background: '#ffffff',
  border: '1px solid #e2e8f0',
  borderRadius: 10,
  padding: 16,
  minWidth: 0,
  overflow: 'hidden',
};

const panelHeader: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  marginBottom: 12,
};

const rowItem: React.CSSProperties = {
  padding: '8px 10px',
  borderRadius: 8,
  background: '#f8fafc',
  border: '1px solid #e2e8f0',
  minWidth: 0,
  overflow: 'hidden',
};

const ellipsisText: React.CSSProperties = {
  fontSize: 13,
  color: '#1e293b',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  maxWidth: '100%',
};

const primaryLink: React.CSSProperties = {
  padding: '8px 14px',
  borderRadius: 8,
  background: '#0f2942',
  color: '#ffffff',
  textDecoration: 'none',
  fontSize: 13,
  fontWeight: 700,
};

const secLink: React.CSSProperties = {
  padding: '8px 14px',
  borderRadius: 8,
  background: '#ffffff',
  color: '#0f172a',
  border: '1px solid #cbd5e1',
  textDecoration: 'none',
  fontSize: 13,
  fontWeight: 600,
};

const smallLink: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  color: '#1d4ed8',
  textDecoration: 'none',
};

const emptyText: React.CSSProperties = {
  fontSize: 13,
  color: '#64748b',
  margin: '6px 0 0',
};
