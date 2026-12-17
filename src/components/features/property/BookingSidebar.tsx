'use client';

import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Heart, MessageCircle, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { PropertyDetail } from '@/types/property';
import { useSavedResource } from '@/hooks/useSavedResource';
import { useAuth } from '@/contexts/AuthContext';
import { messagingService } from '@/services/api/messaging.service';

interface BookingSidebarProps {
  property: PropertyDetail;
  saveEnabled: boolean;
}

export const BookingSidebar: React.FC<BookingSidebarProps> = ({ property, saveEnabled }) => {
  const router = useRouter();
  const { isAuthenticated } = useAuth();
  const {
    isSaved,
    isLoading: isSaving,
    error: saveError,
    toggle,
  } = useSavedResource('listing', property.id, saveEnabled);
  const [dialog, setDialog] = useState<'tour' | null>(null);
  const [isStartingChat, setIsStartingChat] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!dialog) return;

    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialogElement = dialogRef.current;
    const focusableButtons =
      dialogElement?.querySelectorAll<HTMLButtonElement>('button:not([disabled])');
    focusableButtons?.[0]?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDialog(null);
        return;
      }
      if (event.key !== 'Tab' || !focusableButtons?.length) return;

      const first = focusableButtons[0];
      const last = focusableButtons[focusableButtons.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (!dialogElement?.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus();
    };
  }, [dialog]);

  const startConversation = async () => {
    if (!isAuthenticated) {
      router.push('/login?next=%2Fdashboard%2Fmessages');
      return;
    }
    setIsStartingChat(true);
    setChatError(null);
    try {
      const conversation = await messagingService.createConversation({
        contextType: 'listing',
        resourceId: property.id,
      });
      router.push(`/dashboard/messages?conversation=${encodeURIComponent(conversation.id)}`);
    } catch (error) {
      setChatError(error instanceof Error ? error.message : 'Unable to start a conversation');
    } finally {
      setIsStartingChat(false);
    }
  };

  return (
    <motion.div
      id="booking-sidebar"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: 0.2 }}
      className="sticky top-24 p-6 rounded-2xl border border-neutral-200 bg-white shadow-lg space-y-4"
    >
      <div className="border-b border-neutral-200 pb-4">
        <div className="flex items-baseline gap-1">
          <span className="text-3xl font-bold text-neutral-900">${property.price}</span>
          <span className="text-neutral-600">/month</span>
        </div>
        <p className="text-sm text-neutral-600 mt-1">{property.duration}</p>
      </div>

      <div className="space-y-3">
        <motion.button
          type="button"
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.98 }}
          onClick={() => void startConversation()}
          disabled={isStartingChat}
          aria-label={`Message ${property.host.name}`}
          className="w-full py-3 px-4 rounded-lg bg-primary-600 hover:bg-primary-700 text-white font-semibold transition-colors flex items-center justify-center gap-2"
        >
          <MessageCircle size={18} />
          {isStartingChat ? 'Opening conversation...' : 'Message Host'}
        </motion.button>
        <motion.button
          type="button"
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.98 }}
          onClick={() => setDialog('tour')}
          className="w-full py-3 px-4 rounded-lg border-2 border-primary-600 hover:bg-primary-50 text-primary-600 font-semibold transition-colors"
        >
          Schedule Tour
        </motion.button>
      </div>

      <button
        type="button"
        onClick={() => void toggle()}
        disabled={isSaving || !saveEnabled}
        aria-label={isSaved ? 'Unsave listing' : 'Save listing'}
        aria-pressed={isSaved}
        className={`w-full p-3 rounded-lg border transition-all flex items-center justify-center gap-2 ${
          isSaved
            ? 'bg-red-50 border-red-200 text-red-600'
            : 'border-neutral-200 hover:border-neutral-300 text-neutral-700'
        }`}
      >
        <Heart size={18} fill={isSaved ? 'currentColor' : 'none'} />
        <span className="text-sm font-medium">{isSaved ? 'Saved' : 'Save Listing'}</span>
      </button>
      {saveError && (
        <p role="alert" className="text-sm text-red-600">
          {saveError}
        </p>
      )}
      {chatError && (
        <p role="alert" className="text-sm text-red-600">
          {chatError}
        </p>
      )}

      <div className="space-y-3 pt-4 border-t border-neutral-200">
        <div className="flex justify-between items-center">
          <span className="text-sm text-neutral-600">Available</span>
          <span className="text-sm font-semibold text-neutral-900">{property.availability}</span>
        </div>
        <div className="flex justify-between items-center">
          <span className="text-sm text-neutral-600">Lease Period</span>
          <span className="text-sm font-semibold text-neutral-900">{property.duration}</span>
        </div>
        <div className="flex justify-between items-center">
          <span className="text-sm text-neutral-600">Furnished</span>
          <span className="text-sm font-semibold text-neutral-900 capitalize">
            {property.furnished.split('-').join(' ')}
          </span>
        </div>
      </div>

      <div className="p-3 rounded-lg bg-blue-50 border border-blue-100">
        <p className="text-xs text-blue-900">
          Tour scheduling is not connected yet. No tour request or contact details are sent.
        </p>
      </div>

      {dialog && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDialog(null);
          }}
        >
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="listing-action-dialog-title"
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-4">
              <h2 id="listing-action-dialog-title" className="text-lg font-bold text-neutral-900">
                Schedule a tour
              </h2>
              <button
                type="button"
                onClick={() => setDialog(null)}
                aria-label="Close"
                className="rounded-lg p-2 hover:bg-neutral-100"
              >
                <X size={20} />
              </button>
            </div>
            <p className="mt-4 text-sm text-neutral-700" role="status">
              Tour scheduling is not connected yet. No tour request or contact details have been
              sent.
            </p>
            <button
              type="button"
              onClick={() => setDialog(null)}
              className="mt-6 w-full rounded-lg bg-primary-600 px-4 py-2 font-semibold text-white hover:bg-primary-700"
            >
              Close
            </button>
          </motion.div>
        </div>
      )}
    </motion.div>
  );
};
