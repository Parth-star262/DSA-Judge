'use client';

import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import api from '@/lib/api';
import axios from 'axios';

interface User {
  id: string;
  name: string;
  email: string;
  role: 'FREE' | 'ENROLLED' | 'ADMIN';
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  login: (token: string, user: User) => void;
  logout: () => void;
  enroll: () => Promise<{ ok: boolean; message?: string }>;
  isEnrolled: boolean;
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const initializeAuth = async () => {
      const token = localStorage.getItem('token');
      if (!token) {
        if (active) setLoading(false);
        return;
      }

      try {
        const response = await api.get('/auth/me');
        if (active) setUser(response.data);
      } catch {
        localStorage.removeItem('token');
      } finally {
        if (active) setLoading(false);
      }
    };

    void Promise.resolve().then(initializeAuth);
    return () => {
      active = false;
    };
  }, []);

  const login = (token: string, userData: User) => {
    localStorage.setItem('token', token);
    setUser(userData);
  };

  const logout = () => {
    localStorage.removeItem('token');
    setUser(null);
  };

  const enroll = async () => {
    try {
      const res = await api.post('/enrollment/enroll');
      if (res.data?.token) {
        localStorage.setItem('token', res.data.token);
      }
      setUser(prev => prev ? { ...prev, role: 'ENROLLED' } : prev);
      return { ok: true };
    } catch (error: unknown) {
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 401) {
          logout();
          return { ok: false, message: 'Session expired. Please login again.' };
        }
        return { ok: false, message: error.response?.data?.error || 'Enrollment failed' };
      }
      return { ok: false, message: 'Enrollment failed' };
    }
  };

  return (
    <AuthContext.Provider value={{
      user, loading, login, logout, enroll,
      isEnrolled: user?.role === 'ENROLLED' || user?.role === 'ADMIN',
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
