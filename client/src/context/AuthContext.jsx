import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../services/api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadUser = useCallback(async () => {
    const token = localStorage.getItem('vinxa_token');
    if (!token) {
      setUser(null);
      setLoading(false);
      return;
    }

    try {
      const { data } = await api.get('/auth/me');
      setUser(data.user);
    } catch {
      localStorage.removeItem('vinxa_token');
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadUser();
    const onExpired = () => {
      setUser(null);
    };
    window.addEventListener('vinxa-auth-expired', onExpired);
    return () => window.removeEventListener('vinxa-auth-expired', onExpired);
  }, [loadUser]);

  const login = async (email, password) => {
    const { data } = await api.post('/auth/login', { email, password });
    localStorage.setItem('vinxa_token', data.token);
    setUser(data.user);
    return data.user;
  };

  const register = async (name, email, password) => {
    const { data } = await api.post('/auth/register', { name, email, password });
    localStorage.setItem('vinxa_token', data.token);
    setUser(data.user);
    return data.user;
  };

  const exchangeGoogleCode = useCallback(async (code) => {
    const { data } = await api.post('/auth/google/exchange', { code });
    localStorage.setItem('vinxa_token', data.token);
    setUser(data.user);
    return data.user;
  }, []);

  const logout = () => {
    localStorage.removeItem('vinxa_token');
    setUser(null);
  };

  const refreshUser = loadUser;

  return (
    <AuthContext.Provider
      value={{ user, loading, login, register, exchangeGoogleCode, logout, refreshUser, setUser }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
