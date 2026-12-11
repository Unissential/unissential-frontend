'use client';

import { useEffect, useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { motion } from 'framer-motion';
import { CheckCircle, XCircle, Loader } from 'lucide-react';
import Link from 'next/link';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';

function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token');
  const { verifyEmail } = useAuth();
  const { addToast } = useToast();

  const [verificationStatus, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [verificationMessage, setMessage] = useState('Verifying your email...');
  const [email, setEmail] = useState('');
  const status = token ? verificationStatus : 'error';
  const message = token ? verificationMessage : 'No verification token provided';

  useEffect(() => {
    if (!token) return;

    // Verify the token
    const doVerify = async () => {
      try {
        const user = await verifyEmail(token);
        setStatus('success');
        setEmail(user.email);
        setMessage('Email verified successfully!');
        addToast('Your email has been verified!', 'success');
      } catch (error) {
        console.error('Verification error:', error);
        setStatus('error');
        const message =
          error instanceof Error ? error.message : 'An error occurred during verification';
        setMessage(message);
        addToast(message, 'error');
      }
    };

    // Small delay for UX
    const timer = setTimeout(doVerify, 1000);
    return () => clearTimeout(timer);
  }, [token, verifyEmail, addToast]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 to-indigo-50 p-4">
      <motion.div
        className="max-w-md w-full bg-white rounded-2xl shadow-xl p-8 text-center"
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.5 }}
      >
        {/* Icon */}
        <motion.div
          className="mb-6 flex justify-center"
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ delay: 0.3, type: 'spring', stiffness: 100 }}
        >
          {status === 'loading' && <Loader className="w-16 h-16 text-blue-600 animate-spin" />}
          {status === 'success' && <CheckCircle className="w-16 h-16 text-green-500" />}
          {status === 'error' && <XCircle className="w-16 h-16 text-red-500" />}
        </motion.div>

        {/* Message */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.5 }}
        >
          <h1
            className={`text-2xl font-bold mb-2 ${
              status === 'success'
                ? 'text-green-600'
                : status === 'error'
                  ? 'text-red-600'
                  : 'text-gray-900'
            }`}
          >
            {status === 'loading' && 'Verifying Email'}
            {status === 'success' && 'Email Verified!'}
            {status === 'error' && 'Verification Failed'}
          </h1>

          <p
            className={`text-lg ${
              status === 'success'
                ? 'text-green-600'
                : status === 'error'
                  ? 'text-red-600'
                  : 'text-gray-600'
            }`}
          >
            {message}
          </p>

          {status === 'success' && email && (
            <p className="text-gray-600 text-sm mt-4">
              Your email <span className="font-semibold text-indigo-600">{email}</span> has been
              verified.
            </p>
          )}
        </motion.div>

        {/* Actions */}
        {status !== 'loading' && (
          <motion.div
            className="mt-8 space-y-3"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.7 }}
          >
            {status === 'success' && (
              <>
                <Link
                  href="/leasing"
                  className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-3 rounded-lg transition-colors flex items-center justify-center gap-2"
                >
                  <span>Start Browsing Housing</span>
                  <span>→</span>
                </Link>
                <Link
                  href="/login"
                  className="w-full bg-gray-100 hover:bg-gray-200 text-gray-900 font-semibold py-3 rounded-lg transition-colors"
                >
                  Go to Login
                </Link>
              </>
            )}

            {status === 'error' && (
              <>
                <Link
                  href="/signup"
                  className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-3 rounded-lg transition-colors"
                >
                  Back to Signup
                </Link>
                <p className="text-gray-600 text-sm">
                  Return to signup and use the resend option to request a new verification link.
                </p>
              </>
            )}
          </motion.div>
        )}

        {/* Loading message */}
        {status === 'loading' && (
          <motion.p
            className="text-gray-600 text-sm mt-6"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.6 }}
          >
            This may take a few moments...
          </motion.p>
        )}
      </motion.div>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense
      fallback={<div className="flex items-center justify-center min-h-screen">Loading...</div>}
    >
      <VerifyEmailContent />
    </Suspense>
  );
}
