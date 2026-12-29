import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import type { ReactNode } from 'react';
import AppShell from '../components/AppShell';
import './globals.css';

const inter = Inter({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'APA.AI — Bảng Quản Trị Chatbot Học Viên',
  description: 'Quản trị kết nối Facebook/Zalo cá nhân, kho tri thức Q&A, đội ngũ GV/TG/CTV, phiếu hỗ trợ và phản hồi học viên.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi" className={inter.className}>
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
