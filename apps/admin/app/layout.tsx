import type { Metadata } from 'next';
import Link from 'next/link';

import './globals.css';

export const metadata: Metadata = {
  title: 'FaceMark',
  description: 'AI-assisted classroom attendance — the system drafts, the teacher confirms',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="border-b border-neutral-800">
          <nav className="mx-auto flex max-w-5xl items-center gap-6 px-6 py-4">
            <Link href="/" className="font-semibold tracking-tight">
              Face<span className="text-emerald-400">Mark</span>
            </Link>
            <Link href="/enroll" className="text-sm text-neutral-400 hover:text-neutral-100">
              Enroll
            </Link>
            <Link href="/attendance" className="text-sm text-neutral-400 hover:text-neutral-100">
              Take attendance
            </Link>
            <span className="ml-auto rounded-full border border-amber-700/60 bg-amber-950/40 px-3 py-1 text-xs text-amber-300">
              Demo — no student data
            </span>
          </nav>
        </header>
        <main className="mx-auto max-w-5xl px-6 py-10">{children}</main>
      </body>
    </html>
  );
}
