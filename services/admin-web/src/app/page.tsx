'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  IconBook,
  IconChannels,
  IconCheck,
  IconSparkle,
  IconTicket,
  IconUpload,
} from '../components/Icons';

type OverviewData = {
  health: { status?: string; llm_configured?: boolean };
  responses: Array<{
    response_id: string;
    validation_status: string;
    match_score: number | null;
    threshold: number;
    understood_question: string;
    topic_relation?: string;
    created_at?: string;
  }>;
  tickets: Array<{
    ticket_id: string;
    state: string;
    summary: string;
    assignee_id: string | null;
    created_at?: string;
  }>;
  feedbackTotal: number;
  avgRating: number | null;
  qaCount: number;
  threshold: number;
  zaloLive: boolean;
  fbLive: boolean;
  activeGroupsCount: number;
  staffCount: number;
};

function Sparkline({ color, points }: { color: string; points: string }) {
  return (
    <svg width="76" height="32" viewBox="0 0 76 32" fill="none" style={{ flexShrink: 0 }}>
      <polyline
        points={points}
        fill="none"
        stroke={color}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function cleanTicketTitle(raw: string): string {
  return (raw || '')
    .replace(/^\s*\[Khớp\s+\d+%\s*<\s*\d+%\]\s*/i, '')
    .replace(/^\s*\[(?:privacy|shared_link|attachment_media|policy_restricted|complaint|qa_feedback[^\]]*)\]\s*/i, '')
    .replace(/^Câu hỏi hiểu được:\s*/i, '')
    .replace(/^Câu hỏi:\s*/i, '')
    .split(/\s*\|\s*|\r?\n/)[0]
    .trim();
}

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
        feedbackTotal: fb?.stats?.total ?? 0,
        avgRating: fb?.stats?.avg_rating ?? null,
        qaCount: Array.isArray(qa?.items) ? qa.items.length : 0,
        threshold: typeof qa?.threshold === 'number' ? qa.threshold : 80,
        zaloLive: Boolean(ch?.zalo?.health?.live_connected),
        fbLive: Boolean(ch?.facebook?.health?.live_connected),
        activeGroupsCount: groups.filter((g: any) => g.enabled).length,
        staffCount: Array.isArray(ch?.staff) ? ch.staff.length : 0,
      });
    } catch {
      // ignore offline backend
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  const responses = data?.responses ?? [];
  const tickets = data?.tickets ?? [];
  const totalResps = responses.length;
  const groundedCount = responses.filter((r) => r.validation_status === 'grounded').length;
  const handoffCount = totalResps - groundedCount;
  const autoRate = totalResps > 0 ? Math.round((groundedCount / totalResps) * 100) : 0;
  const openTickets = tickets.filter((t) => t.state !== 'resolved').length;
  const resolvedTickets = tickets.length - openTickets;

  // Build 6-bucket visual activity series from recent responses (or gentle baseline when empty)
  const bucketLabels = ['Mốc 1', 'Mốc 2', 'Mốc 3', 'Mốc 4', 'Mốc 5', 'Gần nhất'];
  const totalSeries = [0, 0, 0, 0, 0, 0];
  const aiSeries = [0, 0, 0, 0, 0, 0];
  if (totalResps > 0) {
    const rev = [...responses].reverse();
    rev.forEach((r, idx) => {
      const b = Math.min(5, Math.floor((idx / rev.length) * 6));
      totalSeries[b] += 1;
      if (r.validation_status === 'grounded') aiSeries[b] += 1;
    });
  } else {
    // Subtle preview curve when backend has 0 rows yet
    totalSeries.splice(0, 6, 4, 7, 6, 9, 8, 11);
    aiSeries.splice(0, 6, 3, 5, 4, 7, 6, 9);
  }
  const maxY = Math.max(4, ...totalSeries);
  const chartW = 540;
  const chartH = 160;
  const padX = 24;
  const padY = 16;
  const stepX = (chartW - padX * 2) / 5;
  const toY = (v: number) => chartH - padY - (v / maxY) * (chartH - padY * 2);

  const buildPath = (arr: number[]) =>
    arr
      .map((v, i) => {
        const x = padX + i * stepX;
        const y = toY(v);
        if (i === 0) return `M ${x} ${y}`;
        const prevX = padX + (i - 1) * stepX;
        const prevY = toY(arr[i - 1]);
        const cx = (prevX + x) / 2;
        return `C ${cx} ${prevY}, ${cx} ${y}, ${x} ${y}`;
      })
      .join(' ');

  const totalPath = buildPath(totalSeries);
  const aiPath = buildPath(aiSeries);
  const areaPath = `${totalPath} L ${padX + 5 * stepX} ${chartH - padY} L ${padX} ${chartH - padY} Z`;

  // Donut Chart geometry
  const donutTotal = Math.max(1, totalResps);
  const autoPct = totalResps > 0 ? Math.round((groundedCount / donutTotal) * 100) : 68;
  const handoffPct = 100 - autoPct;
  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  const autoStroke = (autoPct / 100) * circumference;

  const avatarColors = [
    ['var(--primary-soft)', 'var(--primary)'],
    ['var(--blue-soft)', 'var(--blue)'],
    ['var(--amber-soft)', 'var(--amber)'],
    ['var(--green-soft)', 'var(--green)'],
    ['var(--rose-soft)', 'var(--rose)'],
  ];

  return (
    <main className="cx-page">
      {/* Header Row */}
      <div className="cx-page-header">
        <h1 className="cx-h1">Tổng quan</h1>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link href="/channels" className="cx-btn cx-btn-secondary">
            <IconChannels size={14} /> Quản lý Kênh
          </Link>
          <Link href="/knowledge" className="cx-btn cx-btn-primary">
            <IconUpload size={14} /> Nạp Q&amp;A Excel
          </Link>
        </div>
      </div>

      {/* Cognexa Lavender Insight Banner */}
      <div className="cx-banner">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
          <span style={{ color: 'var(--primary)', display: 'inline-flex' }}>
            <IconSparkle size={16} />
          </span>
          <span>
            <strong style={{ color: 'var(--text)' }}>APA.AI</strong>{' '}
            <span style={{ color: 'var(--secondary)' }}>
              {totalResps > 0
                ? `tự giải đáp ${autoRate}% câu hỏi (${groundedCount}/${totalResps} lượt) • ${data?.qaCount ?? 0} cặp Q&A`
                : `${data?.qaCount ?? 0} cặp Q&A • Ngưỡng khớp ${data?.threshold ?? 80}% • ${data?.activeGroupsCount ?? 0} nhóm bật Bot`}
            </span>
          </span>
        </div>
        <Link href="/tickets" style={{ fontSize: 13, fontWeight: 600, color: 'var(--primary)', textDecoration: 'none' }}>
          Xem log AI →
        </Link>
      </div>

      {/* 4 Cognexa KPI Stat Cards */}
      <section className="cx-stats-grid">
        <div className="cx-stat-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--secondary)' }}>Kho Tri Thức Q&amp;A</span>
            <span className="cx-kpi-icon violet"><IconBook size={14} /></span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 8 }}>
            <div className="cx-stat-value">{data?.qaCount ?? 0}</div>
            <Sparkline color="#8b77e7" points="2,26 14,22 26,24 38,16 50,18 62,10 74,6" />
          </div>
          <div style={{ fontSize: 12, color: 'var(--green)', fontWeight: 500 }}>
            Ngưỡng ≥ {data?.threshold ?? 80}%
          </div>
        </div>

        <div className="cx-stat-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--secondary)' }}>Nhóm đang bật Bot</span>
            <span className="cx-kpi-icon blue"><IconChannels size={14} /></span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 8 }}>
            <div className="cx-stat-value">{data?.activeGroupsCount ?? 0}</div>
            <Sparkline color="#5c7bd9" points="2,24 16,20 28,22 42,14 56,16 74,8" />
          </div>
          <div style={{ fontSize: 12, color: 'var(--secondary)' }}>
            {data?.zaloLive ? 'Zalo Live' : 'Zalo Off'} • {data?.fbLive ? 'FB Live' : 'FB Off'}
          </div>
        </div>

        <div className="cx-stat-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--secondary)' }}>Phiếu CTV đang mở</span>
            <span className="cx-kpi-icon amber"><IconTicket size={14} /></span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 8 }}>
            <div className="cx-stat-value">{openTickets}</div>
            <Sparkline color="#d8a94c" points="2,10 16,14 30,12 44,20 58,18 74,24" />
          </div>
          <div style={{ fontSize: 12, color: 'var(--secondary)' }}>
            Đã đóng: {resolvedTickets} phiếu
          </div>
        </div>

        <div className="cx-stat-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--secondary)' }}>Tỉ lệ AI tự trả lời</span>
            <span className="cx-kpi-icon green"><IconCheck size={14} /></span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 8 }}>
            <div className="cx-stat-value">{autoRate}%</div>
            <Sparkline color="#369b7c" points="2,26 16,20 30,22 44,12 58,14 74,6" />
          </div>
          <div style={{ fontSize: 12, color: 'var(--green)', fontWeight: 500 }}>
            {groundedCount}/{totalResps} lượt gần nhất
          </div>
        </div>
      </section>

      {/* Cognexa Charts Row (2.05fr / 1fr) */}
      <section className="cx-grid-chart">
        {/* Left: Dual-spline Area Chart */}
        <div className="cx-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 8 }}>
            <div>
              <h2 className="cx-h2">Hoạt động phản hồi AI</h2>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 6 }}>
                <span style={{ fontSize: 22, fontWeight: 650, letterSpacing: '-0.03em' }}>{totalResps}</span>
                <span style={{ fontSize: 12, color: 'var(--green)', fontWeight: 600 }}>↗ {autoRate}% tự giải đáp</span>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 12, color: 'var(--secondary)' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 8, height: 8, borderRadius: 99, background: '#7a67dc' }} /> Tổng lượt hỏi
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 8, height: 8, borderRadius: 99, background: '#369b7c' }} /> AI tự trả lời
              </span>
            </div>
          </div>

          <svg viewBox={`0 0 ${chartW} ${chartH + 22}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
            <defs>
              <linearGradient id="apaVioletFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#7a67dc" stopOpacity="0.18" />
                <stop offset="100%" stopColor="#7a67dc" stopOpacity="0.0" />
              </linearGradient>
            </defs>
            {[0.25, 0.5, 0.75, 1].map((r) => {
              const y = padY + (chartH - padY * 2) * r;
              return <line key={r} x1={padX} y1={y} x2={chartW - padX} y2={y} stroke="var(--border)" strokeWidth="1" />;
            })}
            <path d={areaPath} fill="url(#apaVioletFill)" />
            <path d={totalPath} fill="none" stroke="#7a67dc" strokeWidth="2.2" strokeLinecap="round" />
            <path d={aiPath} fill="none" stroke="#369b7c" strokeWidth="2" strokeDasharray="5 5" strokeLinecap="round" />
            {bucketLabels.map((lbl, i) => (
              <text
                key={lbl}
                x={padX + i * stepX}
                y={chartH + 14}
                textAnchor="middle"
                fontSize="11"
                fill="var(--muted)"
              >
                {lbl}
              </text>
            ))}
          </svg>
        </div>

        {/* Right: Donut Chart */}
        <div className="cx-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <h2 className="cx-h2" style={{ marginBottom: 12 }}>Tỉ lệ xử lý AI</h2>
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '6px 0' }}>
            <div style={{ position: 'relative', width: 150, height: 150 }}>
              <svg width="150" height="150" viewBox="0 0 150 150" style={{ transform: 'rotate(-90deg)' }}>
                <circle cx="75" cy="75" r={radius} fill="none" stroke="var(--primary-soft)" strokeWidth="18" />
                <circle
                  cx="75"
                  cy="75"
                  r={radius}
                  fill="none"
                  stroke="#7a67dc"
                  strokeWidth="18"
                  strokeDasharray={`${autoStroke} ${circumference}`}
                  strokeLinecap="round"
                />
              </svg>
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <span style={{ fontSize: 11, color: 'var(--muted)' }}>Tổng lượt</span>
                <span style={{ fontSize: 24, fontWeight: 700, letterSpacing: '-0.03em' }}>{totalResps}</span>
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, paddingTop: 10, borderTop: '1px solid var(--border)', fontSize: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--secondary)' }}>
                <span style={{ width: 7, height: 7, borderRadius: 99, background: '#7a67dc' }} /> AI trả lời
              </span>
              <strong>{totalResps > 0 ? `${autoPct}%` : '—'}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--secondary)' }}>
                <span style={{ width: 7, height: 7, borderRadius: 99, background: 'var(--primary-border)' }} /> Chuyển CTV
              </span>
              <strong>{totalResps > 0 ? `${handoffPct}%` : '—'}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ color: 'var(--secondary)' }}>Đội ngũ GV/TG</span>
              <strong>{data?.staffCount ?? 0}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ color: 'var(--secondary)' }}>Feedback HV</span>
              <strong>{data?.feedbackTotal ?? 0}</strong>
            </div>
          </div>
        </div>
      </section>

      {/* Lower Row: Recent Tickets Table + APA.AI Spotlight Card */}
      <section className="cx-grid-lower">
        <div className="cx-card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '16px 20px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <h2 className="cx-h2">Phiếu chuyển CTV gần đây</h2>
              <span className="cx-tab-count">{tickets.length}</span>
            </div>
            <Link href="/tickets" style={{ fontSize: 12, fontWeight: 600, color: 'var(--primary)', textDecoration: 'none' }}>
              Xem tất cả →
            </Link>
          </div>

          {tickets.length === 0 ? (
            <div style={{ padding: '20px', fontSize: 13, color: 'var(--muted)' }}>Chưa có phiếu hỗ trợ nào.</div>
          ) : (
            <div className="cx-table-wrap">
              <table className="cx-table">
                <thead>
                  <tr>
                    <th style={{ width: 110 }}>Mã phiếu</th>
                    <th>Câu hỏi cần hỗ trợ</th>
                    <th style={{ width: 100 }}>Phụ trách</th>
                    <th style={{ width: 115 }}>Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {tickets.slice(0, 5).map((t, idx) => {
                    const [bg, fg] = avatarColors[idx % avatarColors.length];
                    const done = t.state === 'resolved';
                    return (
                      <tr key={t.ticket_id}>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className="cx-avatar" style={{ background: bg, color: fg, width: 26, height: 26, fontSize: 10 }}>
                              #{idx + 1}
                            </span>
                            <span style={{ fontFamily: 'monospace', fontSize: 12, color: 'var(--secondary)' }}>
                              {t.ticket_id.slice(0, 6)}
                            </span>
                          </div>
                        </td>
                        <td style={{ maxWidth: 360 }}>
                          <div className="cx-ellipsis" style={{ fontWeight: 500 }}>
                            {cleanTicketTitle(t.summary)}
                          </div>
                        </td>
                        <td style={{ fontSize: 12, color: 'var(--secondary)' }}>{t.assignee_id || 'CTV'}</td>
                        <td>
                          <span className={`cx-badge ${done ? 'green' : 'violet'}`}>
                            <span className="cx-badge-dot" />
                            {done ? 'Đã xử lý' : 'Đang mở'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right: Cognexa AI Spotlight Card */}
        <div className="cx-spotlight">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <span className="cx-badge violet">
                <IconSparkle size={12} /> APA.AI ENGINE
              </span>
              <span className={`cx-badge ${data?.health?.status === 'ok' ? 'green' : 'amber'}`}>
                <span className="cx-badge-dot" />
                {data?.health?.status === 'ok' ? 'Online' : 'Offline'}
              </span>
            </div>

            <div style={{ fontSize: 12, color: 'var(--secondary)', marginBottom: 4 }}>Tỉ lệ giải đáp tự động</div>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 10 }}>
              <span style={{ fontSize: 32, fontWeight: 650, letterSpacing: '-0.03em', color: 'var(--primary)' }}>
                {autoRate}%
              </span>
              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--green)' }}>
                {groundedCount} tự trả lời / {handoffCount} CTV
              </span>
            </div>

            <div style={{ height: 6, borderRadius: 99, background: 'var(--border)', overflow: 'hidden', marginBottom: 18 }}>
              <div style={{ width: `${Math.max(4, autoRate)}%`, height: '100%', background: 'var(--primary-btn)', borderRadius: 99 }} />
            </div>

            <div style={{ display: 'grid', gap: 8, fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--secondary)' }}>Kho Q&amp;A đã duyệt</span>
                <strong>{data?.qaCount ?? 0} câu</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--secondary)' }}>Đội ngũ GV / TG / CTV</span>
                <strong>{data?.staffCount ?? 0} nhân sự</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--secondary)' }}>Điểm Feedback TB</span>
                <strong>{data?.avgRating != null ? `${data.avgRating} / 5 ★` : '—'}</strong>
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 18 }}>
            <Link href="/knowledge" className="cx-btn cx-btn-secondary">Kho Q&amp;A</Link>
            <Link href="/care" className="cx-btn cx-btn-primary">Feedback ↗</Link>
          </div>
        </div>
      </section>
    </main>
  );
}
