'use client';

import { FormEvent, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Loader, MessageCircle, RefreshCw, Search, Send } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { ConversationDTO, MessageDTO } from '@/types/api';
import { messagingService } from '@/services/api/messaging.service';
import { getMessagingSocket } from '@/services/api/messaging-socket';
import { SafeImage } from '@/components/ui/SafeImage';

function otherParticipant(conversation: ConversationDTO, userId: string) {
  return (
    conversation.participants.find((participant) => participant.id !== userId) ??
    conversation.participants[0]
  );
}

function initials(name: string | undefined) {
  return (
    name
      ?.trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || '?'
  );
}

function ConversationAvatar({
  name,
  profilePicture,
  size,
  isOnline = false,
}: {
  name: string | undefined;
  profilePicture: string | null | undefined;
  size: 'header' | 'list';
  isOnline?: boolean;
}) {
  const dimensions = size === 'header' ? 'h-10 w-10' : 'h-11 w-11';

  return (
    <span
      className={`relative flex ${dimensions} flex-shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary-100 font-semibold text-primary-800`}
    >
      {profilePicture ? (
        <SafeImage
          src={profilePicture}
          alt={name ? `${name} avatar` : 'Student avatar'}
          fill
          unoptimized
          fallback={initials(name)}
          fallbackClassName="bg-primary-100 font-semibold text-primary-800"
        />
      ) : (
        <span aria-hidden="true">{initials(name)}</span>
      )}
      {isOnline && (
        <span
          className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white bg-green-500"
          aria-label="Online"
        />
      )}
    </span>
  );
}

function messageTime(value: string | Date) {
  return new Date(value).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
}

function upsertMessage(messages: MessageDTO[], incoming: MessageDTO) {
  const index = messages.findIndex(
    (message) =>
      message.id === incoming.id ||
      (incoming.clientMessageId !== null && message.clientMessageId === incoming.clientMessageId)
  );
  if (index < 0)
    return [...messages, incoming].sort(
      (left, right) => new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime()
    );
  const updated = [...messages];
  updated[index] = incoming;
  return updated;
}

function MessagesContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const [conversations, setConversations] = useState<ConversationDTO[]>([]);
  const [totalConversations, setTotalConversations] = useState(0);
  const [conversationPage, setConversationPage] = useState(1);
  const [conversationSearch, setConversationSearch] = useState('');
  const [loadingMoreConversations, setLoadingMoreConversations] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    searchParams.get('conversation')
  );
  const [messages, setMessages] = useState<MessageDTO[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [loadedConversationOwner, setLoadedConversationOwner] = useState<string | null>(null);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [messageError, setMessageError] = useState<string | null>(null);
  const [socketError, setSocketError] = useState<string | null>(null);
  const [messageLoadAttempt, setMessageLoadAttempt] = useState(0);
  const [inputValue, setInputValue] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [pendingMessage, setPendingMessage] = useState<{
    content: string;
    clientMessageId: string;
    status: 'pending' | 'failed';
  } | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [typingUserIds, setTypingUserIds] = useState<string[]>([]);
  const selectedIdRef = useRef<string | null>(null);
  const userIdRef = useRef<string | undefined>(undefined);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentlyTypingRef = useRef(false);
  const messagesLoadedRef = useRef(false);
  const typingExpiryTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const conversationSearchRef = useRef('');
  const lastConversationSearchRef = useRef<string | null>(null);
  const messageStateKey = JSON.stringify([
    selectedId,
    isAuthenticated,
    user?.id,
    messageLoadAttempt,
  ]);
  const [previousMessageStateKey, setPreviousMessageStateKey] = useState(messageStateKey);

  if (previousMessageStateKey !== messageStateKey) {
    setPreviousMessageStateKey(messageStateKey);
    setLoadingMessages(!!selectedId && isAuthenticated);
    setMessageError(null);
    setMessages([]);
    setPendingMessage(null);
    setOnlineUserIds([]);
    setTypingUserIds([]);
    setHasMore(false);
    setNextCursor(null);
  }

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    userIdRef.current = user?.id;
  }, [user?.id]);

  const loadConversations = useCallback(async (silent = false, search = '') => {
    if (!silent) setLoadingConversations(true);
    setListError(null);
    try {
      const result = await messagingService.listConversations(1, 30, search);
      setConversations(result.data);
      setTotalConversations(result.pagination.total);
      setConversationPage(1);
      setSelectedId((current) => current ?? result.data[0]?.id ?? null);
    } catch (error) {
      setListError(error instanceof Error ? error.message : 'Unable to load conversations');
    } finally {
      if (!silent) setLoadingConversations(false);
    }
  }, []);

  const loadMoreConversations = async () => {
    if (loadingMoreConversations || conversations.length >= totalConversations) return;
    setLoadingMoreConversations(true);
    try {
      const nextPage = conversationPage + 1;
      const result = await messagingService.listConversations(nextPage, 30, conversationSearch);
      setConversations((current) => [
        ...current,
        ...result.data.filter(
          (conversation) => !current.some((item) => item.id === conversation.id)
        ),
      ]);
      setConversationPage(nextPage);
    } catch (error) {
      setListError(error instanceof Error ? error.message : 'Unable to load more conversations');
    } finally {
      setLoadingMoreConversations(false);
    }
  };

  useEffect(() => {
    if (isAuthLoading || !isAuthenticated || !user?.id) return;
    let active = true;
    messagingService
      .listConversations(1, 30, '')
      .then((result) => {
        if (!active) return;
        setListError(null);
        setConversations(result.data);
        setTotalConversations(result.pagination.total);
        setConversationPage(1);
        setSelectedId((current) => current ?? result.data[0]?.id ?? null);
      })
      .catch((error: unknown) => {
        if (active)
          setListError(error instanceof Error ? error.message : 'Unable to load conversations');
      })
      .finally(() => {
        if (active) {
          setLoadingConversations(false);
          setLoadedConversationOwner(user.id);
        }
      });
    return () => {
      active = false;
    };
  }, [isAuthLoading, isAuthenticated, user?.id]);

  useEffect(() => {
    conversationSearchRef.current = conversationSearch;
    if (lastConversationSearchRef.current === null) {
      lastConversationSearchRef.current = conversationSearch;
      return;
    }
    if (lastConversationSearchRef.current === conversationSearch) return;
    if (!isAuthenticated) return;
    const timer = setTimeout(() => {
      lastConversationSearchRef.current = conversationSearch;
      void loadConversations(false, conversationSearch);
    }, 250);
    return () => clearTimeout(timer);
  }, [conversationSearch, isAuthenticated, loadConversations]);

  useEffect(() => {
    if (!isAuthenticated || !user?.id) return;
    const socket = getMessagingSocket();
    const typingTimers = typingExpiryTimersRef.current;
    const onMessage = (message: MessageDTO) => {
      if (message.conversationId === selectedIdRef.current) {
        setMessages((current) => upsertMessage(current, message));
        if (document.visibilityState === 'visible') {
          void messagingService
            .markRead(message.conversationId)
            .then(() => loadConversations(true))
            .catch((error: unknown) => {
              setMessageError(
                error instanceof Error ? error.message : 'Unable to update read state'
              );
            });
        }
      }
      void loadConversations(true, conversationSearchRef.current);
    };
    const onConversationCreated = () => void loadConversations(true, conversationSearchRef.current);
    const onConversationUpdated = () => void loadConversations(true, conversationSearchRef.current);
    const onSocketConnect = () => setSocketError(null);
    const onSocketError = () =>
      setSocketError(
        'Realtime connection is unavailable. Messages can still be sent and will sync when reconnected.'
      );
    const onReconnect = () => {
      const activeId = selectedIdRef.current;
      if (!activeId || !messagesLoadedRef.current) return;
      void messagingService
        .getMessages(activeId)
        .then(async (result) => {
          if (selectedIdRef.current !== activeId) return;
          setMessages((current) => result.data.reduce(upsertMessage, current));
          setHasMore(result.pagination.hasMore);
          setNextCursor(result.pagination.nextCursor);
          if (document.visibilityState === 'visible') {
            await messagingService.markRead(activeId);
            void loadConversations(true);
          }
        })
        .catch((error: unknown) => {
          setMessageError(
            error instanceof Error ? error.message : 'Unable to retrieve missed messages'
          );
        });
    };
    const onPresenceSnapshot = (event: { conversationId: string; onlineUserIds: string[] }) => {
      if (event.conversationId === selectedIdRef.current) setOnlineUserIds(event.onlineUserIds);
    };
    const onPresenceUpdate = (event: { userId: string; isOnline: boolean }) => {
      setOnlineUserIds((current) =>
        event.isOnline
          ? Array.from(new Set([...current, event.userId]))
          : current.filter((id) => id !== event.userId)
      );
    };
    const onTyping = (event: { conversationId: string; userId: string; isTyping: boolean }) => {
      if (event.conversationId !== selectedIdRef.current || event.userId === userIdRef.current)
        return;
      const existingTimer = typingTimers.get(event.userId);
      if (existingTimer) clearTimeout(existingTimer);
      setTypingUserIds((current) =>
        event.isTyping
          ? Array.from(new Set([...current, event.userId]))
          : current.filter((id) => id !== event.userId)
      );
      if (event.isTyping) {
        typingTimers.set(
          event.userId,
          setTimeout(() => {
            typingTimers.delete(event.userId);
            setTypingUserIds((current) => current.filter((id) => id !== event.userId));
          }, 5000)
        );
      } else {
        typingTimers.delete(event.userId);
      }
    };
    const onMessageRead = (event: {
      conversationId: string;
      userId: string;
      lastReadAt: string | Date;
    }) => {
      setConversations((current) =>
        current.map((conversation) =>
          conversation.id !== event.conversationId
            ? conversation
            : {
                ...conversation,
                participants: conversation.participants.map((participant) =>
                  participant.id === event.userId
                    ? { ...participant, lastReadAt: event.lastReadAt }
                    : participant
                ),
              }
        )
      );
    };

    socket.on('message:new', onMessage);
    socket.on('conversation:created', onConversationCreated);
    socket.on('conversation:updated', onConversationUpdated);
    socket.on('connect', onSocketConnect);
    socket.on('connect_error', onSocketError);
    socket.on('presence:snapshot', onPresenceSnapshot);
    socket.on('presence:update', onPresenceUpdate);
    socket.on('typing:update', onTyping);
    socket.on('message:read', onMessageRead);
    socket.on('connect', onReconnect);
    return () => {
      socket.off('message:new', onMessage);
      socket.off('conversation:created', onConversationCreated);
      socket.off('conversation:updated', onConversationUpdated);
      socket.off('connect', onSocketConnect);
      socket.off('connect_error', onSocketError);
      socket.off('presence:snapshot', onPresenceSnapshot);
      socket.off('presence:update', onPresenceUpdate);
      socket.off('typing:update', onTyping);
      socket.off('message:read', onMessageRead);
      socket.off('connect', onReconnect);
      typingTimers.forEach((timer) => clearTimeout(timer));
      typingTimers.clear();
    };
  }, [isAuthenticated, user?.id, loadConversations]);

  useEffect(() => {
    if (!selectedId || !isAuthenticated) {
      messagesLoadedRef.current = false;
      return;
    }
    let active = true;
    const socket = getMessagingSocket();
    const joinConversation = () => socket.emit('conversation:join', { conversationId: selectedId });
    const handleVisibility = () => {
      if (document.visibilityState !== 'visible' || !messagesLoadedRef.current) return;
      void messagingService
        .markRead(selectedId)
        .then(() => loadConversations(true))
        .catch((error: unknown) => {
          if (active)
            setMessageError(error instanceof Error ? error.message : 'Unable to update read state');
        });
    };
    document.addEventListener('visibilitychange', handleVisibility);
    if (socket.connected) joinConversation();
    else socket.once('connect', joinConversation);

    messagingService
      .getMessages(selectedId)
      .then(async (result) => {
        if (!active) return;
        messagesLoadedRef.current = true;
        setMessages(result.data);
        setHasMore(result.pagination.hasMore);
        setNextCursor(result.pagination.nextCursor);
        try {
          if (document.visibilityState === 'visible') {
            await messagingService.markRead(selectedId);
            if (active) void loadConversations(true);
          }
        } catch {
          if (active)
            setMessageError(
              'Messages loaded, but the read state could not be updated. Retry below.'
            );
        }
      })
      .catch((error: unknown) => {
        if (active)
          setMessageError(error instanceof Error ? error.message : 'Unable to load messages');
      })
      .finally(() => {
        if (active) setLoadingMessages(false);
      });

    return () => {
      active = false;
      messagesLoadedRef.current = false;
      document.removeEventListener('visibilitychange', handleVisibility);
      socket.off('connect', joinConversation);
      socket.emit('conversation:leave', { conversationId: selectedId });
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      currentlyTypingRef.current = false;
    };
  }, [selectedId, isAuthenticated, user?.id, loadConversations, messageLoadAttempt]);

  const selectedConversation = conversations.find((conversation) => conversation.id === selectedId);
  const participant =
    selectedConversation && user?.id ? otherParticipant(selectedConversation, user.id) : undefined;

  const selectConversation = (conversationId: string) => {
    setSelectedId(conversationId);
    setInputValue('');
    setMessageError(null);
    router.replace(
      conversationId
        ? `/dashboard/messages?conversation=${encodeURIComponent(conversationId)}`
        : '/dashboard/messages',
      { scroll: false }
    );
  };

  const loadOlderMessages = async () => {
    if (!selectedId || !nextCursor || loadingOlder) return;
    setLoadingOlder(true);
    setMessageError(null);
    try {
      const result = await messagingService.getMessages(selectedId, nextCursor);
      setMessages((current) => [...result.data, ...current]);
      setHasMore(result.pagination.hasMore);
      setNextCursor(result.pagination.nextCursor);
    } catch (error) {
      setMessageError(error instanceof Error ? error.message : 'Unable to load older messages');
    } finally {
      setLoadingOlder(false);
    }
  };

  const sendContent = async (content: string, clientMessageId: string) => {
    if (!selectedId || !user?.id || isSending) return;
    setIsSending(true);
    setMessageError(null);
    setPendingMessage({ content, clientMessageId, status: 'pending' });
    try {
      const message = await messagingService.sendMessage(selectedId, content, clientMessageId);
      setPendingMessage(null);
      setMessages((current) => upsertMessage(current, message));
      setInputValue((current) => (current.trim() === content ? '' : current));
      void loadConversations(true);
    } catch (error) {
      setPendingMessage({ content, clientMessageId, status: 'failed' });
      setMessageError(
        error instanceof Error ? error.message : 'Unable to send message. Retry to safely resend.'
      );
    } finally {
      setIsSending(false);
    }
  };

  const handleSend = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedId || !user?.id || !inputValue.trim() || isSending) return;
    const content = inputValue.trim();
    const failed = pendingMessage?.status === 'failed' ? pendingMessage : null;
    const clientMessageId =
      failed?.content === content ? failed.clientMessageId : crypto.randomUUID();
    await sendContent(content, clientMessageId);
  };

  const handleInputChange = (value: string) => {
    setInputValue(value);
    if (!selectedId) return;
    const socket = getMessagingSocket();
    if (value.trim() && !currentlyTypingRef.current) {
      currentlyTypingRef.current = true;
      socket.emit('typing:start', { conversationId: selectedId });
    }
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => {
      if (currentlyTypingRef.current) {
        currentlyTypingRef.current = false;
        socket.emit('typing:stop', { conversationId: selectedId });
      }
    }, 900);
  };

  const retryMessages = () => {
    const failedMessage = pendingMessage?.status === 'failed' ? pendingMessage : null;
    if (failedMessage && selectedId) {
      void sendContent(failedMessage.content, failedMessage.clientMessageId);
      return;
    }
    if (selectedId) setMessageLoadAttempt((attempt) => attempt + 1);
  };

  if (isAuthLoading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center" role="status">
        <Loader className="animate-spin" />
        <span className="ml-3">Restoring your session...</span>
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    return (
      <section className="mx-auto max-w-xl rounded-2xl border border-neutral-200 bg-white p-8 text-center">
        <MessageCircle className="mx-auto h-10 w-10 text-primary-600" />
        <h1 className="mt-4 text-2xl font-bold text-neutral-900">Sign in to view messages</h1>
        <p className="mt-2 text-neutral-600">Your conversations are private to your account.</p>
        <button
          onClick={() => router.push('/login')}
          className="mt-5 rounded-lg bg-primary-600 px-5 py-2.5 font-semibold text-white hover:bg-primary-700"
        >
          Go to login
        </button>
      </section>
    );
  }

  return (
    <section className="space-y-5">
      <header>
        <h1 className="text-3xl font-bold text-neutral-900">Messages</h1>
        <p className="mt-1 text-neutral-600">{totalConversations} conversations</p>
      </header>
      {socketError && (
        <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
          {socketError}
        </p>
      )}

      <div className="grid min-h-[65vh] grid-cols-1 gap-4 overflow-hidden rounded-2xl border border-neutral-200 bg-white lg:h-[700px] lg:min-h-0 lg:grid-cols-3">
        <aside
          className={`${selectedId ? 'hidden lg:flex' : 'flex'} min-h-0 flex-col border-neutral-200 lg:col-span-1 lg:border-r`}
        >
          <div className="border-b border-neutral-200 p-4">
            <h2 className="font-bold text-neutral-900">Conversations</h2>
            <label className="mt-3 flex items-center gap-2 rounded-lg border border-neutral-300 px-3 py-2 focus-within:ring-2 focus-within:ring-primary-100">
              <Search size={16} className="text-neutral-500" />
              <input
                type="search"
                value={conversationSearch}
                onChange={(event) => setConversationSearch(event.target.value)}
                placeholder="Search conversations"
                aria-label="Search conversations"
                className="min-w-0 flex-1 text-sm outline-none"
              />
            </label>
          </div>
          {loadingConversations || loadedConversationOwner !== user.id ? (
            <div className="flex flex-1 items-center justify-center text-neutral-600" role="status">
              <Loader className="animate-spin" />
              <span className="ml-2">Loading conversations...</span>
            </div>
          ) : listError ? (
            <div className="p-5 text-center">
              <p className="text-sm text-red-700" role="alert">
                {listError}
              </p>
              <button
                onClick={() => void loadConversations()}
                className="mt-3 inline-flex items-center gap-2 rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium hover:bg-neutral-50"
              >
                <RefreshCw size={16} /> Retry
              </button>
            </div>
          ) : conversations.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
              <MessageCircle className="h-9 w-9 text-neutral-400" />
              <p className="mt-3 font-semibold text-neutral-900">No conversations yet</p>
              <p className="mt-1 text-sm text-neutral-600">
                Start a conversation from a property, marketplace item, or roommate profile.
              </p>
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto">
              {conversations.map((conversation) => {
                const person = otherParticipant(conversation, user.id);
                return (
                  <button
                    key={conversation.id}
                    onClick={() => selectConversation(conversation.id)}
                    aria-current={selectedId === conversation.id ? 'true' : undefined}
                    className={`flex w-full min-w-0 items-center gap-3 border-b border-neutral-100 p-4 text-left transition-colors hover:bg-neutral-50 ${selectedId === conversation.id ? 'bg-primary-50' : ''}`}
                  >
                    <ConversationAvatar
                      name={person?.name}
                      profilePicture={person?.profilePicture}
                      size="list"
                      isOnline={Boolean(person && onlineUserIds.includes(person.id))}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-neutral-900">
                        {person?.name || 'Student'}
                      </span>
                      <span className="block truncate text-xs text-neutral-600">
                        {conversation.lastMessage?.content ||
                          conversation.context?.title ||
                          'Conversation started'}
                      </span>
                      <span className="mt-1 block text-xs text-neutral-600">
                        {messageTime(conversation.updatedAt)}
                      </span>
                    </span>
                    {conversation.unreadCount > 0 && (
                      <span
                        className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary-600 px-1 text-xs font-semibold text-white"
                        aria-label={`${conversation.unreadCount} unread messages`}
                      >
                        {conversation.unreadCount}
                      </span>
                    )}
                  </button>
                );
              })}
              {conversations.length < totalConversations && (
                <div className="p-3 text-center">
                  <button
                    disabled={loadingMoreConversations}
                    onClick={() => void loadMoreConversations()}
                    className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50"
                  >
                    {loadingMoreConversations ? 'Loading...' : 'Load more conversations'}
                  </button>
                </div>
              )}
            </div>
          )}
        </aside>

        <div
          className={`${selectedId ? 'flex' : 'hidden lg:flex'} min-h-[65vh] min-w-0 flex-col lg:col-span-2 lg:min-h-0`}
        >
          {!selectedId ? (
            <div className="hidden flex-1 flex-col items-center justify-center p-6 text-center text-neutral-600 lg:flex">
              <MessageCircle className="h-10 w-10 text-neutral-300" />
              <p className="mt-3">Choose a conversation to view messages.</p>
            </div>
          ) : (
            <>
              <header className="flex min-w-0 items-center gap-3 border-b border-neutral-200 p-4">
                <button
                  onClick={() => selectConversation('')}
                  className="rounded-lg p-2 text-neutral-600 hover:bg-neutral-100 lg:hidden"
                  aria-label="Back to conversations"
                >
                  <ArrowLeft size={20} />
                </button>
                <ConversationAvatar
                  name={participant?.name}
                  profilePicture={participant?.profilePicture}
                  size="header"
                />
                <div className="min-w-0 flex-1">
                  <h2 className="truncate font-bold text-neutral-900">
                    {participant?.name || 'Conversation'}
                  </h2>
                  <p className="text-xs text-neutral-600">
                    {participant && onlineUserIds.includes(participant.id)
                      ? 'Online'
                      : typingUserIds.length > 0
                        ? 'Typing…'
                        : ' '}
                  </p>
                </div>
                {selectedConversation?.context && (
                  <Link
                    href={
                      selectedConversation.context.type === 'listing'
                        ? `/leasing/${selectedConversation.context.resourceId}`
                        : `/${selectedConversation.context.type === 'marketplace' ? 'marketplace' : 'roommates'}/${selectedConversation.context.resourceId}`
                    }
                    className="hidden max-w-40 truncate text-sm font-medium text-primary-700 hover:underline sm:block"
                    title={selectedConversation.context.title}
                  >
                    {selectedConversation.context.title}
                  </Link>
                )}
              </header>

              {messageError && (
                <div className="flex items-start justify-between gap-3 border-b border-red-100 bg-red-50 px-4 py-3">
                  <p className="text-sm text-red-800" role="alert">
                    {messageError}
                  </p>
                  <button
                    onClick={retryMessages}
                    className="flex-shrink-0 text-sm font-semibold text-red-800 underline"
                  >
                    {pendingMessage?.status === 'failed' ? 'Retry send' : 'Retry'}
                  </button>
                </div>
              )}

              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4">
                {loadingMessages ? (
                  <div
                    className="flex flex-1 items-center justify-center text-neutral-600"
                    role="status"
                  >
                    <Loader className="animate-spin" />
                    <span className="ml-2">Loading messages...</span>
                  </div>
                ) : (
                  <div className="mt-auto space-y-4" aria-live="polite">
                    {hasMore && (
                      <div className="text-center">
                        <button
                          disabled={loadingOlder}
                          onClick={() => void loadOlderMessages()}
                          className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
                        >
                          {loadingOlder ? 'Loading...' : 'Load older messages'}
                        </button>
                      </div>
                    )}
                    {messages.length === 0 ? (
                      <p className="py-8 text-center text-sm text-neutral-500">
                        No messages yet. Send the first message.
                      </p>
                    ) : (
                      messages.map((message) => {
                        const own = message.senderId === user.id;
                        const readAt = participant?.lastReadAt
                          ? new Date(participant.lastReadAt).getTime()
                          : 0;
                        const isRead = own && readAt >= new Date(message.createdAt).getTime();
                        return (
                          <div
                            key={message.id}
                            className={`flex ${own ? 'justify-end' : 'justify-start'}`}
                          >
                            <div
                              className={`max-w-[85%] break-words rounded-2xl px-4 py-2.5 sm:max-w-[70%] ${own ? 'rounded-br-sm bg-primary-600 text-white' : 'rounded-bl-sm bg-neutral-100 text-neutral-900'}`}
                            >
                              <p
                                className={`whitespace-pre-wrap text-sm ${own ? 'text-white' : 'text-neutral-900'}`}
                              >
                                {message.content}
                              </p>
                              <time
                                className={`mt-1 block text-right text-[11px] ${own ? 'text-white' : 'text-neutral-600'}`}
                                dateTime={new Date(message.createdAt).toISOString()}
                              >
                                {messageTime(message.createdAt)}
                              </time>
                              {own && (
                                <span className="block text-right text-[10px] text-white">
                                  {isRead ? 'Read' : 'Sent'}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                    {pendingMessage && (
                      <div className="flex justify-end">
                        <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-primary-600 px-4 py-2.5 text-white sm:max-w-[70%]">
                          <p className="whitespace-pre-wrap text-sm">{pendingMessage.content}</p>
                          <span className="mt-1 block text-right text-[11px] text-white">
                            {pendingMessage.status === 'pending' ? 'Sending…' : 'Not sent'}
                          </span>
                          {pendingMessage.status === 'failed' && (
                            <button
                              type="button"
                              disabled={isSending}
                              onClick={retryMessages}
                              className="mt-1 block ml-auto text-xs font-semibold underline disabled:opacity-50"
                            >
                              Retry
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <form
                onSubmit={handleSend}
                className="flex gap-2 border-t border-neutral-200 p-3 sm:p-4"
              >
                <input
                  type="text"
                  value={inputValue}
                  maxLength={5000}
                  onChange={(event) => handleInputChange(event.target.value)}
                  placeholder="Type a message..."
                  aria-label="Message"
                  className="min-w-0 flex-1 rounded-lg border border-neutral-300 px-4 py-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
                />
                <button
                  type="submit"
                  disabled={!inputValue.trim() || isSending}
                  aria-label="Send message"
                  className="flex items-center justify-center gap-2 rounded-lg bg-primary-600 px-4 py-2.5 font-semibold text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isSending ? <Loader size={18} className="animate-spin" /> : <Send size={18} />}
                  <span className="hidden sm:inline">Send</span>
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

export default function MessagesPage() {
  return (
    <Suspense fallback={<p role="status">Loading messages...</p>}>
      <MessagesContent />
    </Suspense>
  );
}
