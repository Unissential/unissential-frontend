'use client';

import Link from 'next/link';
import Image from 'next/image';
import { Menu, Bell, LogOut, MessageCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { motion } from 'framer-motion';
import { useCurrentUser } from '@/hooks/useDashboard';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useMessaging } from '@/contexts/MessagingContext';

interface DashboardNavbarProps {
  onMenuClick: () => void;
  sidebarOpen: boolean;
}

export function DashboardNavbar({ onMenuClick, sidebarOpen }: DashboardNavbarProps) {
  const { user } = useCurrentUser();
  const { unreadCount, notificationUnreadCount } = useMessaging();
  const { logout } = useAuth();
  const { addToast } = useToast();
  const router = useRouter();
  const [profileOpen, setProfileOpen] = useState(false);
  const profileImage = user?.profilePicture || user?.avatar;
  const initials =
    user?.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || 'U';

  const handleLogout = async () => {
    try {
      await logout();
      router.push('/');
    } catch (error) {
      addToast(error instanceof Error ? error.message : 'Logout failed', 'error');
    }
  };

  return (
    <motion.nav
      initial={{ y: -80 }}
      animate={{ y: 0 }}
      transition={{ duration: 0.4 }}
      className="fixed top-0 left-0 right-0 z-50 bg-white border-b border-neutral-200 backdrop-blur-sm bg-white/95"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-20">
          {/* Left: Logo + Menu Button */}
          <div className="flex items-center gap-4">
            {/* Menu Button (Mobile) */}
            <button
              onClick={onMenuClick}
              aria-label="Toggle dashboard menu"
              aria-expanded={sidebarOpen}
              className="lg:hidden p-2 hover:bg-neutral-100 rounded-lg transition-colors"
            >
              <Menu size={20} className="text-neutral-700" />
            </button>

            {/* Logo */}
            <Link href="/" className="flex items-center gap-2">
              <div className="w-8 h-8 bg-primary-600 rounded-lg flex items-center justify-center">
                <span className="text-white font-bold">U</span>
              </div>
              <span className="hidden sm:block font-bold text-neutral-900">Unissential</span>
            </Link>
          </div>

          {/* Right: Notifications + Profile */}
          <div className="flex items-center gap-4">
            <Link
              href="/dashboard/messages"
              aria-label={unreadCount > 0 ? `Messages, ${unreadCount} unread` : 'Messages'}
              className="relative rounded-lg p-2.5 transition-colors hover:bg-neutral-100"
            >
              <MessageCircle size={20} className="text-neutral-700" />
              {unreadCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary-600 px-1 text-[10px] font-semibold text-white">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </Link>

            {/* Notifications Button */}
            <Link
              href="/dashboard/notifications"
              aria-label={
                notificationUnreadCount > 0
                  ? `Notifications, ${notificationUnreadCount} unread`
                  : 'Notifications'
              }
              className="relative rounded-lg p-2.5 transition-colors hover:bg-neutral-100"
            >
              <Bell size={20} className="text-neutral-700" />
              {notificationUnreadCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white">
                  {notificationUnreadCount > 99 ? '99+' : notificationUnreadCount}
                </span>
              )}
            </Link>

            {/* Profile Dropdown */}
            <div className="relative">
              <motion.button
                whileHover={{ scale: 1.05 }}
                onClick={() => setProfileOpen(!profileOpen)}
                aria-expanded={profileOpen}
                className="flex items-center gap-2 px-3 py-2 hover:bg-neutral-100 rounded-lg transition-colors"
              >
                {profileImage ? (
                  <Image
                    src={profileImage}
                    alt={user?.name || 'User'}
                    width={32}
                    height={32}
                    unoptimized
                    className="h-8 w-8 rounded-full object-cover"
                  />
                ) : (
                  <span
                    aria-label={`${user?.name || 'User'} profile`}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-100 text-xs font-semibold text-primary-700"
                  >
                    {initials}
                  </span>
                )}
                <span className="hidden sm:block text-sm font-medium text-neutral-700 truncate">
                  {user?.name || 'User'}
                </span>
              </motion.button>

              {/* Dropdown Menu */}
              {profileOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  className="absolute right-0 mt-2 w-48 bg-white rounded-lg shadow-lg border border-neutral-200 overflow-hidden"
                >
                  <Link
                    href="/dashboard/settings"
                    className="block w-full px-4 py-3 text-left text-sm text-neutral-700 hover:bg-neutral-50 transition-colors"
                  >
                    Settings
                  </Link>
                  <button
                    onClick={handleLogout}
                    className="w-full px-4 py-3 text-left text-sm text-red-600 hover:bg-red-50 transition-colors flex items-center gap-2 border-t border-neutral-200"
                  >
                    <LogOut size={16} />
                    Logout
                  </button>
                </motion.div>
              )}
            </div>
          </div>
        </div>
      </div>
    </motion.nav>
  );
}
