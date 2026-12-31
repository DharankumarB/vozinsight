import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import api from '../services/api.js';

export const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState('checking');

  useEffect(() => {
    let active = true;
    api.get('/auth/me')
      .then(({ data }) => {
        if (!active) return;
        setUser(data.user);
        setStatus('authenticated');
      })
      .catch((error) => {
        if (!active) return;
        setUser(null);
        setStatus(error.response?.status === 401 ? 'anonymous' : 'unavailable');
      });

    return () => {
      active = false;
    };
  }, []);

  async function register(credentials) {
    const { data } = await api.post('/auth/register', credentials);
    setUser(data.user);
    setStatus('authenticated');
    return data.user;
  }

  async function login(credentials) {
    const { data } = await api.post('/auth/login', credentials);
    setUser(data.user);
    setStatus('authenticated');
    return data.user;
  }

  /**
   * Exchanges a Google ID token for a VozInsight session.
   *
   * The token is passed straight through and never stored: the session is the
   * cookie the server sets in response, exactly as with a password login, so the
   * rest of the application cannot tell the two apart.
   */
  async function loginWithGoogle(idToken) {
    const { data } = await api.post('/auth/google', { idToken });
    setUser(data.user);
    setStatus('authenticated');
    return data.user;
  }

  async function logout() {
    await api.post('/auth/logout');
    setUser(null);
    setStatus('anonymous');
  }

  const refreshUser = useCallback(async () => {
    const { data } = await api.get('/users/me');
    setUser(data.user);
    setStatus('authenticated');
    return data.user;
  }, []);

  const updateProfile = useCallback(async (profile) => {
    const { data } = await api.patch('/users/me', profile);
    setUser(data.user);
    return data.user;
  }, []);

  const syncUser = useCallback((nextUser) => {
    setUser(nextUser);
    setStatus('authenticated');
  }, []);

  return (
    <AuthContext.Provider value={{ user, status, register, login, loginWithGoogle, logout, refreshUser, updateProfile, syncUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider.');
  }
  return context;
}
