'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import {
  BrandMark,
  IconBell,
  IconBook,
  IconChannels,
  IconChevronRight,
  IconGrid,
  IconHome,
  IconMoon,
  IconPanelLeft,
  IconSearch,
  IconStar,
  IconSun,
  IconTicket,
  IconUsers,
} from './Icons';

type NavItem = {
  href: string;
  label: string;
  icon: ReactNode;
  badgeKey?: 'tickets' | 'live';
};

const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'VẬN HÀNH',
    items: [
      { href: '/', label: 'Tổng quan', icon: <IconGrid /> },
      { href: '/channels', label: 'Kết nối & Nhóm', icon: <IconChannels />, badgeKey: 'live' },
      { href: '/knowledge', label: 'Kho Tri Thức Q&A', icon: <IconBook /> },
      { href: '/staff', label: 'Đội ngũ GV / TG / CTV', icon: <IconUsers /> },
    ],
  },
  {
    title: 'GIÁM SÁT',
    items: [
      { href: '/tickets', label: 'Phiếu CTV & Log AI', icon: <IconTicket />, badgeKey: 'tickets' },
      { href: '/care', label: 'Feedback Học viên', icon: <IconStar /> },
    ],
  },
];

const ROUTE_TITLES: Record<string, string> = {
  '/': 'Tổng quan',
  '/channels': 'Kết nối & Nhóm',
  '/knowledge': 'Kho Tri Thức Q&A',
  '/staff': 'Đội ngũ GV / TG / CTV',
  '/tickets': 'Phiếu CTV & Log AI',
  '/care': 'Feedback Học viên',
};

export default function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [dark, setDark] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [liveStatus, setLiveStatus] = useState<{ zalo: boolean; fb: boolean }>({ zalo: false, fb: false });
  const [openTickets, setOpenTickets] = useState(0);

  useEffect(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem('apa_theme') : null;
    if (saved === 'dark') {
      setDark(true);
      document.documentElement.setAttribute('data-theme', 'dark');
    }
  }, []);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.setAttribute('data-theme', next ? 'dark' : 'light');
    try {
      window.localStorage.setItem('apa_theme', next ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setCmdOpen(false);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    let active = true;
    async function poll() {
      try {
        const [chRes, sbRes] = await Promise.all([
          fetch('/api/channels', { cache: 'no-store' }),
          fetch('/api/sandbox', { cache: 'no-store' }),
        ]);
        const [ch, sb] = await Promise.all([chRes.json(), sbRes.json()]);
        if (active) {
          setLiveStatus({
            zalo: Boolean(ch?.zalo?.health?.live_connected),
            fb: Boolean(ch?.facebook?.health?.live_connected),
          });
          const tks = Array.isArray(sb?.tickets) ? sb.tickets : [];
          setOpenTickets(tks.filter((t: any) => t.state !== 'resolved').length);
        }
      } catch {
        // ignore when backend offline
      }
    }
    poll();
    const timer = setInterval(poll, 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  const currentLabel = ROUTE_TITLES[pathname] ?? 'APA.AI';
  const allItems = NAV_GROUPS.flatMap((g) => g.items);
  const filteredCmd = allItems.filter((it) => it.label.toLowerCase().includes(cmdQuery.trim().toLowerCase()));
  const anyLive = liveStatus.zalo || liveStatus.fb;

  return (
    <div className="cx-shell">
      {/* Cognexa-style Left Sidebar */}
      <aside className={`cx-sidebar${collapsed ? ' collapsed' : ''}`}>
        {/* Brand Row */}
        <div
          style={{
            height: 64,
            padding: collapsed ? '0 14px' : '0 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: collapsed ? 'center' : 'space-between',
            gap: 8,
          }}
        >
          <Link href="/" style={{ display: 'flex', alignItems: 'center', gap: 9, textDecoration: 'none' }}>
            <BrandMark />
            {!collapsed && (
              <span style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-0.04em', color: 'var(--text)' }}>
                apa<span style={{ color: 'var(--primary)' }}>.</span>ai
              </span>
            )}
          </Link>
          {!collapsed && (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              className="cx-icon-btn"
              style={{ width: 28, height: 28 }}
              title="Thu gọn menu"
            >
              <IconPanelLeft size={14} />
            </button>
          )}
        </div>

        {/* Workspace Box */}
        {!collapsed && (
          <div style={{ padding: '0 14px 12px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '9px 10px',
                borderRadius: 8,
                border: '1px solid var(--border)',
                background: 'linear-gradient(120deg, var(--surface), var(--surface-alt))',
              }}
            >
              <div
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 7,
                  background: 'var(--primary-soft)',
                  color: 'var(--primary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontWeight: 700,
                  fontSize: 12,
                  flexShrink: 0,
                }}
              >
                A
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', lineHeight: 1.2 }}>APA Academy</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 2 }}>
                  <span style={{ fontSize: 11, color: 'var(--muted)' }}>Bot Support</span>
                  <span
                    style={{
                      fontSize: 9,
                      fontWeight: 700,
                      padding: '1px 5px',
                      borderRadius: 4,
                      background: 'var(--primary-soft)',
                      color: 'var(--primary)',
                    }}
                  >
                    AI
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Navigation Groups */}
        <nav style={{ flex: 1, overflowY: 'auto', padding: collapsed ? '6px 10px' : '4px 14px' }}>
          {NAV_GROUPS.map((grp) => (
            <div key={grp.title} style={{ marginBottom: 16 }}>
              {!collapsed && (
                <div className="cx-eyebrow" style={{ padding: '6px 10px 6px', fontSize: 10 }}>
                  {grp.title}
                </div>
              )}
              <div style={{ display: 'grid', gap: 3 }}>
                {grp.items.map((item) => {
                  const isActive = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`cx-nav-item${isActive ? ' active' : ''}`}
                      style={collapsed ? { justifyContent: 'center', padding: 0 } : undefined}
                      title={collapsed ? item.label : undefined}
                    >
                      <span style={{ display: 'inline-flex', flexShrink: 0 }}>{item.icon}</span>
                      {!collapsed && <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.label}</span>}
                      {!collapsed && item.badgeKey === 'tickets' && openTickets > 0 && (
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            padding: '1px 6px',
                            borderRadius: 5,
                            background: isActive ? 'var(--surface)' : 'var(--hover)',
                            color: isActive ? 'var(--primary)' : 'var(--secondary)',
                          }}
                        >
                          {openTickets}
                        </span>
                      )}
                      {!collapsed && item.badgeKey === 'live' && (
                        <span
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: 99,
                            background: anyLive ? 'var(--green)' : 'var(--faint)',
                            flexShrink: 0,
                          }}
                        />
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Footer Channel Status + Admin */}
        <div style={{ padding: collapsed ? '12px 10px' : '12px 14px', borderTop: '1px solid var(--border)' }}>
          {!collapsed && (
            <div
              style={{
                padding: '10px 11px',
                borderRadius: 8,
                background: 'linear-gradient(135deg, var(--primary-soft), var(--surface))',
                border: '1px solid var(--primary-border)',
                marginBottom: 10,
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text)', marginBottom: 7 }}>Trạng thái kênh</div>
              <div style={{ display: 'flex', gap: 6 }}>
                <span className={`cx-badge ${liveStatus.zalo ? 'green' : ''}`} style={{ flex: 1, justifyContent: 'center' }}>
                  <span className="cx-badge-dot" /> Zalo {liveStatus.zalo ? 'Live' : 'Off'}
                </span>
                <span className={`cx-badge ${liveStatus.fb ? 'green' : ''}`} style={{ flex: 1, justifyContent: 'center' }}>
                  <span className="cx-badge-dot" /> FB {liveStatus.fb ? 'Live' : 'Off'}
                </span>
              </div>
            </div>
          )}

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: collapsed ? 'center' : 'space-between',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
              <div className="cx-avatar" style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}>
                AP
              </div>
              {!collapsed && (
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', lineHeight: 1.2 }}>APA Admin</div>
                  <div style={{ fontSize: 11, color: 'var(--muted)' }}>Quản trị viên</div>
                </div>
              )}
            </div>
            {collapsed && (
              <button
                type="button"
                onClick={() => setCollapsed(false)}
                className="cx-icon-btn"
                style={{ width: 28, height: 28 }}
                title="Mở rộng menu"
              >
                <IconPanelLeft size={14} />
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Main Column: Sticky Topbar + Page Workspace */}
      <div className="cx-main">
        <header className="cx-topbar">
          {/* Breadcrumb */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--muted)', minWidth: 0 }}>
            <Link href="/" style={{ display: 'inline-flex', color: 'var(--muted)' }}>
              <IconHome />
            </Link>
            <IconChevronRight />
            <span>APA.AI</span>
            <IconChevronRight />
            <span style={{ color: 'var(--text)', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {currentLabel}
            </span>
          </div>

          {/* Right Controls: Search ⌘K, Theme Toggle, Bell, Avatar */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              onClick={() => {
                setCmdQuery('');
                setCmdOpen(true);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                height: 34,
                padding: '0 10px',
                borderRadius: 7,
                border: '1px solid var(--border)',
                background: 'var(--surface-alt)',
                color: 'var(--muted)',
                fontSize: 13,
                cursor: 'pointer',
                minWidth: 195,
                justifyContent: 'space-between',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <IconSearch size={14} />
                <span>Tìm nhanh...</span>
              </span>
              <kbd
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  padding: '2px 5px',
                  borderRadius: 4,
                  background: 'var(--surface)',
                  border: '1px solid var(--border)',
                  color: 'var(--muted)',
                }}
              >
                ⌘K
              </kbd>
            </button>

            <button type="button" onClick={toggleTheme} className="cx-icon-btn" title="Đổi giao diện Sáng / Tối">
              {dark ? <IconSun /> : <IconMoon />}
            </button>

            <Link href="/tickets" className="cx-icon-btn" style={{ position: 'relative' }} title="Phiếu chờ xử lý">
              <IconBell />
              {openTickets > 0 && (
                <span
                  style={{
                    position: 'absolute',
                    top: 6,
                    right: 6,
                    width: 7,
                    height: 7,
                    borderRadius: 99,
                    background: 'var(--rose)',
                  }}
                />
              )}
            </Link>

            <div className="cx-avatar" style={{ background: 'var(--primary-soft)', color: 'var(--primary)', width: 32, height: 32 }}>
              AP
            </div>
          </div>
        </header>

        <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
      </div>

      {/* Quick Command Palette (⌘K) */}
      {cmdOpen && (
        <div
          onClick={() => setCmdOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(18, 18, 30, 0.45)',
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'center',
            paddingTop: 110,
            zIndex: 80,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: 460,
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              borderRadius: 12,
              boxShadow: 'var(--shadow-pop)',
              overflow: 'hidden',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '12px 14px', borderBottom: '1px solid var(--border)' }}>
              <IconSearch size={16} />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="Đi tới trang..."
                style={{
                  flex: 1,
                  border: 'none',
                  outline: 'none',
                  background: 'transparent',
                  color: 'var(--text)',
                  fontSize: 14,
                }}
              />
            </div>
            <div style={{ padding: 8, display: 'grid', gap: 3 }}>
              {filteredCmd.map((it) => (
                <button
                  key={it.href}
                  type="button"
                  onClick={() => {
                    setCmdOpen(false);
                    router.push(it.href);
                  }}
                  className="cx-nav-item"
                  style={{ width: '100%', background: 'transparent', textAlign: 'left', cursor: 'pointer' }}
                >
                  {it.icon}
                  <span>{it.label}</span>
                </button>
              ))}
              {filteredCmd.length === 0 && (
                <div style={{ padding: '12px 10px', fontSize: 13, color: 'var(--muted)' }}>Không tìm thấy mục phù hợp.</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
