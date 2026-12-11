'use client';

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  ReactNode,
} from 'react';
import { UserDTO } from '@/types/api';
import { authService } from '@/services/api/auth.service';
import { useRouter } from 'next/navigation';

interface AuthContextType {
  user: UserDTO | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  error: string | null;
  signup: (email: string, password: string, name: string, university: string) => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  verifyEmail: (token: string) => Promise<UserDTO>;
  updateUser: (user: UserDTO) => void;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<UserDTO | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const redirectToLogin = () => router.push('/login');
    window.addEventListener('legacy-session-expired', redirectToLogin);
    return () => window.removeEventListener('legacy-session-expired', redirectToLogin);
  }, [router]);

  useEffect(() => {
    let active = true;
    localStorage.removeItem('auth_token');
    localStorage.removeItem('refresh_token');
    localStorage.removeItem('current_user');
    authService
      .getCurrentUser()
      .then((currentUser) => {
        if (active) setUser(currentUser);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to restore session');
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    const expire = () => setUser(null);
    window.addEventListener('session-expired', expire);
    return () => {
      active = false;
      window.removeEventListener('session-expired', expire);
    };
  }, []);

  const signup = async (email: string, password: string, name: string, university: string) => {
    setIsLoading(true);
    setError(null);
    try {
      await authService.signup(email, password, name, university);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Signup failed';
      setError(message);
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const login = async (email: string, password: string) => {
    setIsLoading(true);
    setError(null);
    try {
      const response = await authService.login(email, password);
      setUser(response.user);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Login failed';
      setError(message);
      throw err;
    } finally {
      setIsLoading(false);
    }
  };

  const logout = async () => {
    await authService.logout();
    setUser(null);
    setError(null);
  };

  const verifyEmail = useCallback(async (token: string): Promise<UserDTO> => {
    setIsLoading(true);
    setError(null);
    try {
      const verifiedUser = await authService.verifyEmail(token);
      setUser((current) => (current?.id === verifiedUser.id ? verifiedUser : current));
      return verifiedUser;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Email verification failed';
      setError(message);
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, []);

  const updateUser = (updatedUser: UserDTO) => {
    setUser(updatedUser);
  };

  const clearError = () => setError(null);

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAuthenticated: !!user?.isVerified,
        error,
        signup,
        login,
        logout,
        verifyEmail,
        updateUser,
        clearError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
