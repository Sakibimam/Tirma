'use client';

import React from 'react';
import { useCart } from '@/context/CartContext';
import { CheckCircle2, X } from 'lucide-react';

export const NotificationToast: React.FC = () => {
  const { notificationMessage, clearNotification, setIsCartOpen } = useCart();

  if (!notificationMessage) return null;

  return (
    <div className="fixed bottom-6 right-6 z-50">
      <div className="flex items-center gap-3 rounded-card border border-[color:var(--line)] bg-bark px-4 py-3 text-cream shadow-lift">
        <CheckCircle2 className="h-4 w-4 text-saffron shrink-0" />
        <span className="text-xs font-medium pr-1">{notificationMessage}</span>
        <button
          onClick={() => {
            clearNotification();
            setIsCartOpen(true);
          }}
          className="rounded-full bg-cream/15 px-3 py-1 text-xs font-medium text-cream hover:bg-cream/25 transition-colors"
        >
          View bag
        </button>
        <button
          onClick={clearNotification}
          className="p-1 text-cream/50 hover:text-cream transition-colors"
          aria-label="Close notification"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};
