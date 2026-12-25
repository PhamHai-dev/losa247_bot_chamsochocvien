import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import AppShell from '../components/AppShell';

export const metadata: Metadata = {
  title: 'APA.AI — Hệ Thống Quản Trị Chatbot Học Viên',
  description: 'Quản trị kết nối Facebook/Zalo cá nhân, kho tri thức Q&A, đội ngũ GV/TG/CTV, phiếu hỗ trợ và chăm sóc học viên.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi">
      <body
        style={{
          margin: 0,
          fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
          backgroundColor: '#f8fafc',
          color: '#0f172a',
        }}
      >
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
