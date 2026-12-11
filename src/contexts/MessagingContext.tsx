'use client';

import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { messagingService } from '@/services/api/messaging.service';
import { notificationService } from '@/services/api/notification.service';
import { getMessagingSocket } from '@/services/api/messaging-socket';

interface MessagingContextValue {
  unreadCount: number;
  notificationUnreadCount: number;
  refreshUnreadCount: () => Promise<void>;
  refreshNotificationUnreadCount: () => Promise<void>;
}

const MessagingContext = createContext<MessagingContextValue | null>(null);

export function MessagingProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated, user } = useAuth();
  const [unreadCount, setUnreadCount] = useState(0);
  const [notificationUnreadCount, setNotificationUnreadCount] = useState(0);
  const ownerId = isAuthenticated ? (user?.id ?? null) : null;
  const [countOwnerId, setCountOwnerId] = useState(ownerId);
  const countGeneration = useRef(0);
  if (countOwnerId !== ownerId) {
    setCountOwnerId(ownerId);
    setUnreadCount(0);
    setNotificationUnreadCount(0);
  }

  useEffect(() => {
    countGeneration.current += 1;
    return () => {
      countGeneration.current += 1;
    };
  }, [ownerId]);

  const refreshUnreadCount = useCallback(async () => {
    if (!isAuthenticated) {
      setUnreadCount(0);
      return;
    }
    const generation = countGeneration.current;
    try {
      const count = await messagingService.getUnreadCount();
      if (countGeneration.current === generation) setUnreadCount(count);
    } catch (error) {
      console.error('Unable to refresh unread message count:', error);
    }
  }, [isAuthenticated]);

  const refreshNotificationUnreadCount = useCallback(async () => {
    if (!isAuthenticated) {
      setNotificationUnreadCount(0);
      return;
    }
    const generation = countGeneration.current;
    try {
      const count = await notificationService.getUnreadCount();
      if (countGeneration.current === generation) setNotificationUnreadCount(count);
    } catch (error) {
      console.error('Unable to refresh unread notification count:', error);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated || !user?.id) return;
    const socket = getMessagingSocket();
    const handleUnreadCount = (event: { unreadCount: number }) => setUnreadCount(event.unreadCount);
    const handleNotificationUnreadCount = (event: { unreadCount: number }) =>
      setNotificationUnreadCount(event.unreadCount);
    const handleNewNotification = (event: { unreadCount: number }) =>
      setNotificationUnreadCount(event.unreadCount);
    const refreshOnConversationChange = () => void refreshUnreadCount();
    socket.on('unread-count', handleUnreadCount);
    socket.on('notification:count', handleNotificationUnreadCount);
    socket.on('notification:new', handleNewNotification);
    socket.on('conversation:updated', refreshOnConversationChange);
    socket.on('conversation:created', refreshOnConversationChange);
    const refreshCounts = () => {
      void refreshUnreadCount();
      void refreshNotificationUnreadCount();
    };
    socket.on('connect', refreshCounts);
    socket.connect();
    refreshCounts();
    return () => {
      socket.off('unread-count', handleUnreadCount);
      socket.off('notification:count', handleNotificationUnreadCount);
      socket.off('notification:new', handleNewNotification);
      socket.off('conversation:updated', refreshOnConversationChange);
      socket.off('conversation:created', refreshOnConversationChange);
      socket.off('connect', refreshCounts);
      socket.disconnect();
    };
  }, [isAuthenticated, user?.id, refreshUnreadCount, refreshNotificationUnreadCount]);

  return (
    <MessagingContext.Provider
      value={{
        unreadCount,
        notificationUnreadCount,
        refreshUnreadCount,
        refreshNotificationUnreadCount,
      }}
    >
      {children}
    </MessagingContext.Provider>
  );
}

export function useMessaging() {
  const context = useContext(MessagingContext);
  if (!context) throw new Error('useMessaging must be used within MessagingProvider');
  return context;
}
