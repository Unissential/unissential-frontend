'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import { Archive, Bell, CheckCheck, Loader2, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { NotificationDTO } from '@/types/api';
import { notificationService } from '@/services/api/notification.service';
import { useMessaging } from '@/contexts/MessagingContext';
import { useAuth } from '@/contexts/AuthContext';
import { getMessagingSocket } from '@/services/api/messaging-socket';
import { Pagination } from '@/services/api/client';

const typeIcon: Record<NotificationDTO['type'], string> = {
  message: '💬',
  tour: '📅',
  listing: '📍',
  roommate: '👥',
  product: '🛍️',
  account: '✅',
};

const typeColor: Record<NotificationDTO['type'], string> = {
  message: 'text-blue-600 bg-blue-50',
  tour: 'text-purple-600 bg-purple-50',
  listing: 'text-orange-600 bg-orange-50',
  roommate: 'text-pink-600 bg-pink-50',
  product: 'text-green-600 bg-green-50',
  account: 'text-indigo-600 bg-indigo-50',
};

function getTimeAgo(value: string | Date): string {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return 'Recently';
  const diff = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${days}d ago`;
}

export default function NotificationsPage() {
  const { user, isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const { notificationUnreadCount, refreshNotificationUnreadCount } = useMessaging();
  const [notifications, setNotifications] = useState<NotificationDTO[]>([]);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [typeFilter, setTypeFilter] = useState<NotificationDTO['type'] | 'all'>('all');
  const [refreshLoading, setRefreshLoading] = useState(false);
  const [completedKey, setCompletedKey] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [actionId, setActionId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const requestKey = JSON.stringify([user?.id, filter, typeFilter, retry]);
  const loading = isAuthenticated && (refreshLoading || completedKey !== requestKey);
  const error = completedKey === requestKey ? loadError : null;

  const loadNotifications = useCallback(
    async (page: number, append: boolean) => {
      if (append) setLoadingMore(true);
      else {
        setRefreshLoading(true);
        setError(null);
      }
      try {
        const result = await notificationService.list(
          page,
          20,
          filter,
          typeFilter === 'all' ? undefined : typeFilter
        );
        setNotifications((current) => (append ? [...current, ...result.data] : result.data));
        setPagination(result.pagination);
      } catch (loadError) {
        const message =
          loadError instanceof Error ? loadError.message : 'Failed to load notifications';
        setError(message);
      } finally {
        setRefreshLoading(false);
        setLoadingMore(false);
      }
    },
    [filter, typeFilter]
  );

  useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;
    notificationService
      .list(1, 20, filter, typeFilter === 'all' ? undefined : typeFilter)
      .then((result) => {
        if (!active) return;
        setNotifications(result.data);
        setPagination(result.pagination);
        setError(null);
      })
      .catch((error: unknown) => {
        if (active)
          setError(error instanceof Error ? error.message : 'Failed to load notifications');
      })
      .finally(() => {
        if (active) setCompletedKey(requestKey);
      });
    return () => {
      active = false;
    };
  }, [isAuthenticated, filter, typeFilter, requestKey]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const socket = getMessagingSocket();
    const handleNewNotification = (event: { notification: NotificationDTO }) => {
      if (typeFilter !== 'all' && event.notification.type !== typeFilter) return;
      setNotifications((current) => [
        event.notification,
        ...current.filter((notification) => notification.id !== event.notification.id),
      ]);
    };
    const handleRead = (event: { id?: string }) => {
      if (!event.id) {
        setNotifications((current) =>
          filter === 'unread'
            ? []
            : current.map((notification) => ({ ...notification, isRead: true }))
        );
        return;
      }
      setNotifications((current) =>
        filter === 'unread'
          ? current.filter((notification) => notification.id !== event.id)
          : current.map((notification) =>
              notification.id === event.id ? { ...notification, isRead: true } : notification
            )
      );
    };
    const handleDeleted = (event: { id: string }) =>
      setNotifications((current) => current.filter((notification) => notification.id !== event.id));
    const handleUnread = (event: { notification: NotificationDTO }) => {
      if (typeFilter !== 'all' && event.notification.type !== typeFilter) return;
      setNotifications((current) => [
        event.notification,
        ...current.filter((notification) => notification.id !== event.notification.id),
      ]);
    };
    const handleReconnect = () => void loadNotifications(1, false);
    socket.on('notification:new', handleNewNotification);
    socket.on('notification:read', handleRead);
    socket.on('notification:unread', handleUnread);
    socket.on('notification:deleted', handleDeleted);
    socket.io.on('reconnect', handleReconnect);
    return () => {
      socket.off('notification:new', handleNewNotification);
      socket.off('notification:read', handleRead);
      socket.off('notification:unread', handleUnread);
      socket.off('notification:deleted', handleDeleted);
      socket.io.off('reconnect', handleReconnect);
    };
  }, [filter, isAuthenticated, loadNotifications, typeFilter]);

  const markRead = async (id: string) => {
    setActionId(id);
    setActionError(null);
    try {
      await notificationService.markRead(id);
      setNotifications((current) =>
        filter === 'unread'
          ? current.filter((notification) => notification.id !== id)
          : current.map((notification) =>
              notification.id === id ? { ...notification, isRead: true } : notification
            )
      );
      await refreshNotificationUnreadCount();
    } catch (actionErrorValue) {
      setActionError(
        actionErrorValue instanceof Error
          ? actionErrorValue.message
          : 'Unable to update notification'
      );
    } finally {
      setActionId(null);
    }
  };

  const deleteNotification = async (id: string) => {
    setActionId(id);
    setActionError(null);
    try {
      await notificationService.delete(id);
      setNotifications((current) => current.filter((notification) => notification.id !== id));
      await refreshNotificationUnreadCount();
    } catch (actionErrorValue) {
      setActionError(
        actionErrorValue instanceof Error
          ? actionErrorValue.message
          : 'Unable to delete notification'
      );
    } finally {
      setActionId(null);
    }
  };

  const markUnread = async (id: string) => {
    setActionId(id);
    setActionError(null);
    try {
      const notification = await notificationService.markUnread(id);
      setNotifications((current) =>
        filter === 'unread'
          ? [notification, ...current.filter((item) => item.id !== id)]
          : current.map((item) => (item.id === id ? notification : item))
      );
      await refreshNotificationUnreadCount();
    } catch (actionErrorValue) {
      setActionError(
        actionErrorValue instanceof Error
          ? actionErrorValue.message
          : 'Unable to update notification'
      );
    } finally {
      setActionId(null);
    }
  };

  const markAllRead = async () => {
    setMarkingAll(true);
    setActionError(null);
    try {
      await notificationService.markAllRead();
      setNotifications((current) =>
        filter === 'unread'
          ? []
          : current.map((notification) => ({ ...notification, isRead: true }))
      );
      await refreshNotificationUnreadCount();
    } catch (actionErrorValue) {
      setActionError(
        actionErrorValue instanceof Error
          ? actionErrorValue.message
          : 'Unable to update notifications'
      );
    } finally {
      setMarkingAll(false);
    }
  };

  if (isAuthLoading || loading) {
    return (
      <div
        role="status"
        className="flex min-h-64 items-center justify-center gap-3 text-neutral-600"
      >
        <Loader2 className="h-5 w-5 animate-spin" />
        <span>Loading notifications...</span>
      </div>
    );
  }

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <h1 className="text-3xl font-bold text-neutral-900 sm:text-4xl">Notifications</h1>
          <p className="text-neutral-600">{notificationUnreadCount} unread</p>
        </div>
        {notificationUnreadCount > 0 && (
          <button
            type="button"
            onClick={() => void markAllRead()}
            disabled={markingAll}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-neutral-200 bg-white px-4 py-2 font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-60"
          >
            {markingAll ? <Loader2 size={18} className="animate-spin" /> : <CheckCheck size={18} />}
            Mark all as read
          </button>
        )}
      </div>

      <div className="flex gap-2" role="group" aria-label="Filter notifications">
        {(['all', 'unread'] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setFilter(value)}
            aria-pressed={filter === value}
            className={`min-h-11 rounded-lg px-4 py-2 font-medium transition-colors ${
              filter === value
                ? 'bg-primary-600 text-white shadow-md'
                : 'border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'
            }`}
          >
            {value === 'all' ? 'All' : 'Unread'}
          </button>
        ))}
      </div>

      <label className="block max-w-xs text-sm font-medium text-neutral-700">
        Category
        <select
          value={typeFilter}
          onChange={(event) => setTypeFilter(event.target.value as NotificationDTO['type'] | 'all')}
          className="mt-1 min-h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-neutral-900"
        >
          <option value="all">All categories</option>
          <option value="account">Account</option>
          <option value="message">Messages</option>
          <option value="tour">Tours</option>
          <option value="listing">Housing</option>
          <option value="roommate">Roommates</option>
          <option value="product">Marketplace</option>
        </select>
      </label>

      {actionError && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          {actionError}
        </div>
      )}

      {error ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-6 text-center">
          <p className="font-medium text-red-800">{error}</p>
          <button
            type="button"
            onClick={() => setRetry((attempt) => attempt + 1)}
            className="mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary-600 px-4 py-2 font-semibold text-white hover:bg-primary-700"
          >
            <RefreshCw size={17} />
            Retry
          </button>
        </div>
      ) : notifications.length > 0 ? (
        <>
          <div className="space-y-3">
            {notifications.map((notification) => (
              <motion.article
                key={notification.id}
                layout
                className={`rounded-lg border p-4 ${
                  notification.isRead
                    ? 'border-neutral-200 bg-white'
                    : 'border-primary-200 bg-primary-50'
                }`}
              >
                <div className="flex items-start gap-3 sm:gap-4">
                  <div
                    className={`flex-shrink-0 rounded-lg p-3 text-2xl ${typeColor[notification.type]}`}
                  >
                    {typeIcon[notification.type]}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-2">
                      <h2 className="break-words font-semibold text-neutral-900">
                        {notification.title}
                      </h2>
                      {!notification.isRead && (
                        <span
                          aria-label="Unread"
                          className="mt-2 h-2 w-2 flex-shrink-0 rounded-full bg-primary-600"
                        />
                      )}
                    </div>
                    <p className="mt-1 break-words text-sm text-neutral-600">
                      {notification.message}
                    </p>
                    <p className="mt-2 text-xs text-neutral-500">
                      {getTimeAgo(notification.createdAt)}
                    </p>
                    {notification.href && (
                      <Link
                        href={notification.href}
                        className="mt-3 inline-block font-medium text-primary-700 underline"
                      >
                        View details
                      </Link>
                    )}
                  </div>
                  <div className="flex flex-shrink-0 gap-1">
                    {notification.isRead ? (
                      <button
                        type="button"
                        aria-label={`Mark ${notification.title} as unread`}
                        title="Mark as unread"
                        disabled={actionId === notification.id}
                        onClick={() => void markUnread(notification.id)}
                        className="rounded-lg p-2 hover:bg-neutral-100 disabled:opacity-50"
                      >
                        {actionId === notification.id ? (
                          <Loader2 size={18} className="animate-spin text-neutral-600" />
                        ) : (
                          <RotateCcw size={18} className="text-neutral-600" />
                        )}
                      </button>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Mark ${notification.title} as read`}
                        title="Mark as read"
                        disabled={actionId === notification.id}
                        onClick={() => void markRead(notification.id)}
                        className="rounded-lg p-2 hover:bg-neutral-100 disabled:opacity-50"
                      >
                        {actionId === notification.id ? (
                          <Loader2 size={18} className="animate-spin text-neutral-600" />
                        ) : (
                          <Archive size={18} className="text-neutral-600" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`Delete ${notification.title}`}
                      title="Delete"
                      disabled={actionId === notification.id}
                      onClick={() => void deleteNotification(notification.id)}
                      className="rounded-lg p-2 hover:bg-red-100 disabled:opacity-50"
                    >
                      <Trash2 size={18} className="text-red-600" />
                    </button>
                  </div>
                </div>
              </motion.article>
            ))}
          </div>
          {pagination && pagination.page < pagination.pages && (
            <div className="text-center">
              <button
                type="button"
                onClick={() => void loadNotifications(pagination.page + 1, true)}
                disabled={loadingMore}
                className="min-h-11 rounded-lg border border-neutral-200 bg-white px-5 py-2 font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-60"
              >
                {loadingMore ? 'Loading...' : 'Load more'}
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="rounded-xl border border-neutral-200 bg-white py-16 text-center">
          <Bell className="mx-auto mb-4 h-12 w-12 text-neutral-400" />
          <h2 className="mb-2 text-xl font-bold text-neutral-900">All caught up</h2>
          <p className="text-neutral-600">
            You have no {filter === 'unread' ? 'unread ' : ''}notifications.
          </p>
        </div>
      )}
    </motion.div>
  );
}
