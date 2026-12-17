'use client';

import { Sidebar } from './Sidebar';
import { DashboardNavbar } from './DashboardNavbar';
import { useDashboard } from '@/hooks/useDashboard';
import { motion } from 'framer-motion';
import { MessagingProvider } from '@/contexts/MessagingContext';

interface DashboardLayoutProps {
  children: React.ReactNode;
}

export function DashboardLayout({ children }: DashboardLayoutProps) {
  const { sidebarOpen, toggleSidebar } = useDashboard();

  return (
    <MessagingProvider>
      <div className="min-h-screen bg-neutral-50">
        <DashboardNavbar onMenuClick={toggleSidebar} sidebarOpen={sidebarOpen} />
        <div className="flex">
          <Sidebar isOpen={sidebarOpen} onClose={toggleSidebar} />
          <main className="min-w-0 flex-1 pt-20 pb-8">
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3 }}
              className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8"
            >
              {children}
            </motion.div>
          </main>
        </div>
        {sidebarOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            onClick={toggleSidebar}
            className="fixed inset-0 bg-black/50 z-30 lg:hidden"
          />
        )}
      </div>
    </MessagingProvider>
  );
}
