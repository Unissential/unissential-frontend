'use client';

import type { ReactNode } from 'react';
import { Navbar, Footer } from '@/components/layout';
import { AuthProvider } from '@/contexts/AuthContext';
import { ToastProvider } from '@/contexts/ToastContext';
import { ToastContainer } from '@/components/ui/ToastContainer';

export function ClientAppShell({ children }: { children: ReactNode }) {
  return (
    <AuthProvider>
      <ToastProvider>
        <Navbar />
        <main>{children}</main>
        <Footer />
        <ToastContainer />
      </ToastProvider>
    </AuthProvider>
  );
}
