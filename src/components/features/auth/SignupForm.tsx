'use client';

import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { motion } from 'framer-motion';
import { signupSchema, SignupFormData } from '@/lib/validation/auth';
import { AuthInput, PasswordInput, AuthCard, VerificationPending } from './index';
import { Mail, Lock, User, CheckCircle, AlertCircle } from 'lucide-react';
import Link from 'next/link';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { useRouter } from 'next/navigation';

export function SignupForm() {
  const router = useRouter();
  const { signup } = useAuth();
  const { addToast } = useToast();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isWaitingVerification, setIsWaitingVerification] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState('');
  const [verificationName, setVerificationName] = useState('');

  const {
    register,
    handleSubmit,
    formState: { errors },
    control,
  } = useForm<SignupFormData>({
    resolver: zodResolver(signupSchema),
    mode: 'onBlur',
  });

  const password = useWatch({ control, name: 'password' });

  const onSubmit = async (data: SignupFormData) => {
    setIsLoading(true);
    setError(null);
    setVerificationEmail(data.email);
    setVerificationName(data.fullName);

    try {
      // Extract university from email domain for now (could be improved with a select)
      const emailDomain = data.email.trim().split('@')[1].toUpperCase();

      await signup(data.email, data.password, data.fullName, emailDomain);

      // Show verification pending screen
      setIsWaitingVerification(true);
      addToast('If verification is needed, check your email for a link', 'success');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to create account';
      setError(message);
      addToast(message, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  if (isWaitingVerification) {
    return (
      <AuthCard
        title="Check Your Email"
        description="If verification is needed, we will send a link"
      >
        <VerificationPending email={verificationEmail} fullName={verificationName} />
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Create Account" description="Join our exclusive student housing community">
      {error && (
        <motion.div
          role="alert"
          className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 flex items-center gap-2"
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0" />
          <div className="text-sm text-red-700">
            <p>{error}</p>
            <p>
              If you already signed up or delivery failed, you can request a verification link. Wait
              at least 60 seconds between requests.
            </p>
            <button
              type="button"
              className="underline"
              onClick={() => setIsWaitingVerification(true)}
            >
              Request verification email
            </button>
          </div>
        </motion.div>
      )}
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-1">
        {/* Full Name */}
        <AuthInput
          {...register('fullName')}
          id="fullName"
          label="Full Name"
          placeholder="John Doe"
          error={errors.fullName}
          icon={<User className="w-5 h-5" />}
          disabled={isLoading}
        />

        {/* Email */}
        <AuthInput
          {...register('email')}
          id="email"
          label="University Email"
          type="email"
          placeholder="john@university.edu"
          error={errors.email}
          icon={<Mail className="w-5 h-5" />}
          disabled={isLoading}
        />

        {/* Password */}
        <PasswordInput
          {...register('password')}
          id="password"
          label="Password"
          placeholder="Create a strong password"
          error={errors.password}
          showStrength
          password={password}
          disabled={isLoading}
        />

        {/* Confirm Password */}
        <PasswordInput
          {...register('confirmPassword')}
          id="confirmPassword"
          label="Confirm Password"
          placeholder="Re-enter your password"
          error={errors.confirmPassword}
          disabled={isLoading}
        />

        {/* Terms Checkbox */}
        <motion.div
          className="mt-6 mb-6 flex items-start gap-3"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.4 }}
        >
          <input
            {...register('termsAccepted')}
            id="terms"
            type="checkbox"
            aria-invalid={errors.termsAccepted ? true : undefined}
            aria-describedby={errors.termsAccepted ? 'terms-error' : undefined}
            className="mt-1 w-5 h-5 rounded border-2 border-gray-500 text-indigo-600 focus:ring-2 focus:ring-indigo-500 cursor-pointer transition-all"
            disabled={isLoading}
          />
          <label htmlFor="terms" className="text-sm text-gray-700 leading-relaxed cursor-pointer">
            I agree to the{' '}
            <a href="#" className="text-indigo-600 hover:text-indigo-700 font-medium">
              Terms of Service
            </a>{' '}
            and{' '}
            <a href="#" className="text-indigo-600 hover:text-indigo-700 font-medium">
              Privacy Policy
            </a>
          </label>
        </motion.div>

        {errors.termsAccepted && (
          <motion.p
            id="terms-error"
            role="alert"
            className="text-red-600 text-sm font-medium flex items-center gap-1 -mt-4"
            initial={{ opacity: 0, y: -5 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
          >
            <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
              <path
                fillRule="evenodd"
                d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z"
                clipRule="evenodd"
              />
            </svg>
            {errors.termsAccepted.message}
          </motion.p>
        )}

        {/* Submit Button */}
        <motion.button
          type="submit"
          disabled={isLoading}
          className="w-full mt-8 bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-400 text-white font-semibold py-3 rounded-lg transition-all duration-200 flex items-center justify-center gap-2 group"
          whileHover={!isLoading ? { scale: 1.01 } : {}}
          whileTap={!isLoading ? { scale: 0.99 } : {}}
        >
          {isLoading ? (
            <>
              <motion.div
                className="w-5 h-5 border-2 border-white border-t-transparent rounded-full"
                animate={{ rotate: 360 }}
                transition={{
                  duration: 0.8,
                  repeat: Infinity,
                  ease: 'linear',
                }}
              />
              <span>Creating Account...</span>
            </>
          ) : (
            <>
              <span>Create Account</span>
              <motion.svg
                className="w-5 h-5"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                initial={{ x: 0 }}
                whileHover={{ x: 5 }}
                transition={{ duration: 0.3 }}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M13 7l5 5m0 0l-5 5m5-5H6"
                />
              </motion.svg>
            </>
          )}
        </motion.button>

        {/* Login Link */}
        <motion.p
          className="text-center text-gray-600 text-sm mt-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.5, delay: 0.5 }}
        >
          Already have an account?{' '}
          <Link
            href="/login"
            className="text-indigo-600 hover:text-indigo-700 font-semibold transition-colors"
          >
            Log in
          </Link>
        </motion.p>
      </form>
    </AuthCard>
  );
}
