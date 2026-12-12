'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useUser } from '@/context/UserContext';
import { X, User, Lock, Mail, Award, Package, LogOut, CheckCircle } from 'lucide-react';

export const UserAuthModal: React.FC = () => {
  const { user, isLoggedIn, isUserModalOpen, setIsUserModalOpen, login, logout, orders } = useUser();
  const [activeTab, setActiveTab] = useState<'signin' | 'register'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  if (!isUserModalOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;

    login(email, name || undefined);
    setSuccessNotice(activeTab === 'signin' ? 'Welcome back to the Tea Society.' : 'Patron account established.');
    setTimeout(() => {
      setSuccessNotice(null);
    }, 2000);
  };

  const handleDemoLogin = () => {
    login('arjun.varma@tirma-tea.org', 'Arjun Varma');
    setSuccessNotice('Signed in with Patron Demo Account');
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
                <span className="tabular-nums text-xs text-bark-50">
                  {orders.length}
                </span>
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
                Sign in to view orders and save your delivery details.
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
                    placeholder="Arjun Varma"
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

              <div>
                <label className="block text-xs text-bark mb-1">
                  Password
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-soft border border-[color:var(--line)] bg-white px-3.5 py-2 text-sm text-bark focus:border-garden-500 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                className="w-full btn btn-primary py-2.5 text-xs"
              >
                {activeTab === 'signin' ? 'Sign in' : 'Create account'}
              </button>
            </form>

            <div className="relative my-5 text-center">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-[color:var(--line)]" />
              </div>
              <span className="relative bg-cream px-3 text-xs text-bark-50">or</span>
            </div>

            <button
              type="button"
              onClick={handleDemoLogin}
              className="w-full rounded-full border border-[color:var(--line)] bg-white py-2 text-xs text-bark-70 hover:bg-cream-100 transition-colors"
            >
              Sign in with demo account
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
