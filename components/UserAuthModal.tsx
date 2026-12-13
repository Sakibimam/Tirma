'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useUser } from '@/context/UserContext';
import { X, Mail, Package, LogOut, CheckCircle } from 'lucide-react';

export const UserAuthModal: React.FC = () => {
  const { user, isLoggedIn, isUserModalOpen, setIsUserModalOpen, login, logout } = useUser();
  const [activeTab, setActiveTab] = useState<'signin' | 'register'>('signin');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  const [sending, setSending] = useState(false);

  if (!isUserModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || sending) return;
    setSending(true);
    try {
      await login(email, activeTab === 'register', name);
      setSuccessNotice('If this address can sign in, a sign-in link will arrive shortly.');
    } catch (error) {
      setSuccessNotice(error instanceof Error ? error.message : 'Could not send a sign-in link.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-bark/60 backdrop-blur-sm transition-opacity">
      <div className="relative w-full max-w-md rounded-card bg-cream border border-[color:var(--line)] p-7 sm:p-9 shadow-lift-lg">
        {/* Close Button */}
        <button
          onClick={() => setIsUserModalOpen(false)}
          className="absolute right-4 top-4 p-1 text-bark-50 hover:text-bark transition-colors"
          aria-label="Close modal"
        >
          <X className="h-4 w-4" />
        </button>

        {isLoggedIn && user ? (
          /* Logged In Profile */
          <div>
            <div className="flex items-center gap-3.5 border-b border-[color:var(--line)] pb-5">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-garden-500 text-cream font-display text-lg">
                {user.name.charAt(0)}
              </div>
              <div>
                <h3 className="font-display text-lg font-medium text-bark">{user.name}</h3>
                <p className="text-xs text-bark-50">{user.email}</p>
              </div>
            </div>

            {/* Quick Actions */}
            <div className="mt-5 space-y-2">
              <Link
                href="/orders"
                onClick={() => setIsUserModalOpen(false)}
                className="flex items-center justify-between rounded-soft border border-[color:var(--line)] bg-white/80 p-3.5 hover:bg-white transition-colors"
              >
                <div className="flex items-center gap-3">
                  <Package className="h-4 w-4 text-bark-70" />
                  <span className="text-sm font-medium text-bark">
                    Orders &amp; tracking
                  </span>
                </div>
              </Link>
            </div>

            <div className="mt-6 border-t border-[color:var(--line)] pt-4">
              <button
                onClick={logout}
                className="flex w-full items-center justify-center gap-2 rounded-soft border border-clay-400/30 py-2.5 text-xs text-clay-400 hover:bg-clay-100/50 transition-colors"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            </div>
          </div>
        ) : (
          /* Sign In / Register */
          <div>
            <div className="text-center mb-6">
              <h3 className="font-display text-2xl font-normal text-bark">
                Your account
              </h3>
              <p className="text-xs text-bark-50 mt-1">
                Sign in by email to view your orders.
              </p>
            </div>

            {successNotice && (
              <div className="mb-4 flex items-center gap-2 rounded-soft bg-garden-50 p-3 text-xs text-garden-600 border border-garden-200">
                <CheckCircle className="h-4 w-4 shrink-0" />
                {successNotice}
              </div>
            )}

            {/* Tabs */}
            <div className="flex border-b border-[color:var(--line)] mb-6">
              <button
                type="button"
                onClick={() => setActiveTab('signin')}
                className={`flex-1 py-2 text-xs font-medium transition-colors ${
                  activeTab === 'signin'
                    ? 'border-b-2 border-bark text-bark'
                    : 'text-bark-50 hover:text-bark'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('register')}
                className={`flex-1 py-2 text-xs font-medium transition-colors ${
                  activeTab === 'register'
                    ? 'border-b-2 border-bark text-bark'
                    : 'text-bark-50 hover:text-bark'
                }`}
              >
                Create account
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
              {activeTab === 'register' && (
                <div>
                  <label className="block text-xs text-bark mb-1">
                    Full name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    autoComplete="name"
                    className="w-full rounded-soft border border-[color:var(--line)] bg-white px-3.5 py-2 text-sm text-bark focus:border-garden-500 focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs text-bark mb-1">
                  Email address
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@domain.com"
                  className="w-full rounded-soft border border-[color:var(--line)] bg-white px-3.5 py-2 text-sm text-bark focus:border-garden-500 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={sending}
                className="w-full btn btn-primary py-2.5 text-xs"
              >
                {sending ? 'Sending…' : 'Send sign-in link'}
              </button>
            </form>

          </div>
        )}
      </div>
    </div>
  );
};
