import type { Metadata } from 'next';
import { ClientAppShell } from '@/components/layout/ClientAppShell';
import '@/styles/globals.css';

export const metadata: Metadata = {
  title: 'Unissential | Student Living',
  description: 'Find student housing, roommates, and marketplace essentials.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ClientAppShell>{children}</ClientAppShell>
      </body>
    </html>
  );
}
