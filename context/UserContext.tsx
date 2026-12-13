'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';

type UserContextType = {
  user: { name: string; email: string } | null;
  isLoggedIn: boolean;
  isUserModalOpen: boolean;
  setIsUserModalOpen: (open: boolean) => void;
  accessToken: string | undefined;
  login: (email: string, create: boolean, name?: string) => Promise<void>;
  logout: () => Promise<void>;
};

const UserContext = createContext<UserContextType | undefined>(undefined);

export function UserProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [isUserModalOpen, setIsUserModalOpen] = useState(false);

  useEffect(() => {
    const client = getSupabaseBrowserClient();
    const subscription = client?.auth.onAuthStateChange((_event, next) => setSession(next));
    try {
      localStorage.removeItem('tirma_user');
      localStorage.removeItem('tirma_orders');
    } catch {}
    return () => subscription?.data.subscription.unsubscribe();
  }, []);

  const user = session?.user.email ? {
    name: typeof session.user.user_metadata.name === 'string'
      ? session.user.user_metadata.name : session.user.email.split('@')[0],
    email: session.user.email,
  } : null;

  async function login(email: string, create: boolean, name?: string) {
    const client = getSupabaseBrowserClient();
    if (!client) throw new Error('Account sign-in is unavailable.');
    const { error } = await client.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: create, data: name ? { name } : undefined, emailRedirectTo: new URL('/orders', window.location.origin).href },
    });
    if (error && error.status !== 400 && error.status !== 422) throw new Error('Could not send a sign-in link. Try again shortly.');
  }

  async function logout() {
    await getSupabaseBrowserClient()?.auth.signOut();
  }

  return <UserContext.Provider value={{
    user, isLoggedIn: !!user, isUserModalOpen, setIsUserModalOpen, accessToken: session?.access_token, login, logout,
  }}>{children}</UserContext.Provider>;
}

export function useUser() {
  const context = useContext(UserContext);
  if (!context) throw new Error('useUser must be used within a UserProvider');
  return context;
}
