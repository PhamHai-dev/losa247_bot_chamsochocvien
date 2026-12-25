'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';

type NavItem = {
  href: string;
  label: string;
  icon: string;
};

const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'VẬN HÀNH',
    items: [
      { href: '/', label: 'Tổng quan', icon: '▣' },
      { href: '/channels', label: 'Kết nối & Nhóm', icon: '⇄' },
      { href: '/knowledge', label: 'Kho Tri Thức Q&A', icon: '▤' },
      { href: '/staff', label: 'Đội ngũ GV / TG / CTV', icon: '◎' },
    ],
  },
  {
    title: 'GIÁM SÁT',
    items: [
      { href: '/tickets', label: 'Phiếu CTV & Log AI', icon: '⚑' },
      { href: '/care', label: 'Feedback Học viên', icon: '♡' },
    ],
  },
];

export default function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [liveStatus, setLiveStatus] = useState<{ zalo: boolean; fb: boolean }>({ zalo: false, fb: false });

  useEffect(() => {
    let active = true;
    async function check() {
      try {
        const res = await fetch('/api/channels', { cache: 'no-store' });
        const json = await res.json();
        if (active) {
          setLiveStatus({
            zalo: Boolean(json?.zalo?.health?.live_connected),
            fb: Boolean(json?.facebook?.health?.live_connected),
          });
        }
      } catch {
        // ignore
      }
    }
    check();
    const timer = setInterval(check, 8000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  return (
    <div style={{ display: 'flex', minHeight: '100vh', background: '#f8fafc', color: '#0f172a' }}>
      <aside
        style={{
          width: 232,
          flexShrink: 0,
          background: '#ffffff',
          borderRight: '1px solid #e2e8f0',
          display: 'flex',
          flexDirection: 'column',
          position: 'sticky',
          top: 0,
          height: '100vh',
          boxSizing: 'border-box',
        }}
      >
        <div style={{ padding: '16px 16px 14px', borderBottom: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            style={{
              width: 32,
              height: 32,
              borderRadius: 8,
              background: '#0f2942',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 800,
              fontSize: 12,
            }}
          >
            APA
          </div>
          <div style={{ fontWeight: 800, fontSize: 15, color: '#0f2942' }}>APA.AI Portal</div>
        </div>

        <nav style={{ flex: 1, overflowY: 'auto', padding: '12px 10px' }}>
          {NAV_GROUPS.map((grp) => (
            <div key={grp.title} style={{ marginBottom: 14 }}>
              <div
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  letterSpacing: '0.06em',
                  color: '#94a3b8',
                  padding: '0 10px 6px',
                }}
              >
                {grp.title}
              </div>
              <div style={{ display: 'grid', gap: 2 }}>
                {grp.items.map((item) => {
                  const isActive = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '9px 10px',
                        borderRadius: 8,
                        textDecoration: 'none',
                        background: isActive ? '#0f2942' : 'transparent',
                        color: isActive ? '#ffffff' : '#1e293b',
                        fontSize: 13,
                        fontWeight: isActive ? 700 : 600,
                      }}
                    >
                      <span style={{ fontSize: 14, width: 18, textAlign: 'center', opacity: isActive ? 1 : 0.75 }}>
                        {item.icon}
                      </span>
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div style={{ padding: '12px 14px', borderTop: '1px solid #e2e8f0', background: '#f8fafc', display: 'flex', gap: 6 }}>
          <span style={statusPill(liveStatus.zalo)}>
            <span style={dot(liveStatus.zalo)} /> Zalo {liveStatus.zalo ? 'Live' : 'Off'}
          </span>
          <span style={statusPill(liveStatus.fb)}>
            <span style={dot(liveStatus.fb)} /> FB {liveStatus.fb ? 'Live' : 'Off'}
          </span>
        </div>
      </aside>

      <div style={{ flex: 1, minWidth: 0, overflowX: 'hidden' }}>{children}</div>
    </div>
  );
}

function statusPill(ok: boolean): React.CSSProperties {
  return {
    flex: 1,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    fontSize: 11,
    fontWeight: 700,
    padding: '4px 6px',
    borderRadius: 6,
    background: ok ? '#dcfce7' : '#f1f5f9',
    color: ok ? '#166534' : '#64748b',
    border: `1px solid ${ok ? '#86efac' : '#e2e8f0'}`,
  };
}

function dot(ok: boolean): React.CSSProperties {
  return {
    width: 6,
    height: 6,
    borderRadius: 99,
    background: ok ? '#16a34a' : '#94a3b8',
  };
}
