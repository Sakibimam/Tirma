'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useUser } from '@/context/UserContext';
import { useCart } from '@/context/CartContext';
import { ArrowRight, Search, AlertCircle, CheckCircle, Package } from 'lucide-react';
import { Order } from '@/types';
import { productsData } from '@/lib/teaData';

export default function OrdersPage() {
  const { orders: localOrders, isLoggedIn, user, setIsUserModalOpen } = useUser();
  const { addToCart, setIsCartOpen } = useCart();

  // State for fetched user orders from backend
  const [serverOrders, setServerOrders] = useState<Order[]>([]);
  const [isLoadingUserOrders, setIsLoadingUserOrders] = useState(false);

  // State for guest consignment lookup
  const [searchReference, setSearchReference] = useState('');
  const [searchEmail, setSearchEmail] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchedOrder, setSearchedOrder] = useState<Order | null>(null);

  // Fetch real database orders for logged-in user
  useEffect(() => {
    if (user?.email) {
      setIsLoadingUserOrders(true);
      fetch('/api/orders/user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: user.email }),
      })
        .then((res) => res.json())
        .then((data) => {
          if (data.orders && Array.isArray(data.orders)) {
            // Map items with productsData if available
            const hydrated: Order[] = data.orders.map((o: any) => ({
              ...o,
              items: (o.items || []).map((item: any) => {
                const prod = productsData.find((p) => p.title === item.productTitle) || productsData[0];
                return {
                  product: prod,
                  selectedSize: item.selectedSize || 'Standard',
                  quantity: item.quantity || 1,
                };
              }),
            }));
            setServerOrders(hydrated);
          }
        })
        .catch((err) => console.error('Failed to fetch user orders:', err))
        .finally(() => setIsLoadingUserOrders(false));
    }
  }, [user]);

  // Handle guest lookup form
  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchReference.trim() || !searchEmail.trim()) {
      setSearchError('Please enter both your Consignment Reference and Email.');
      return;
    }

    setIsSearching(true);
    setSearchError(null);
    setSearchedOrder(null);

    try {
      const res = await fetch('/api/orders/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderReference: searchReference.trim(),
          email: searchEmail.trim(),
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'No matching consignment found.');
      }

      const ord = data.order;
      const hydratedOrder: Order = {
        ...ord,
        items: (ord.items || []).map((item: any) => {
          const prod = productsData.find((p) => p.title === item.productTitle) || productsData[0];
          return {
            product: prod,
            selectedSize: item.selectedSize || 'Standard',
            quantity: item.quantity || 1,
          };
        }),
      };

      setSearchedOrder(hydratedOrder);
    } catch (err: any) {
      setSearchError(err.message || 'Lookup encountered an error.');
    } finally {
      setIsSearching(false);
    }
  };

  // Combine unique orders
  const displayOrders = serverOrders.length > 0 ? serverOrders : localOrders;

  return (
    <div className="bg-cream min-h-screen py-12 lg:py-20">
      <div className="max-w-4xl mx-auto px-6 sm:px-10 lg:px-16">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8 pb-6 border-b border-[color:var(--line)]">
          <div>
            <p className="eyebrow">Account</p>
            <h1 className="font-display text-3xl sm:text-4xl font-normal text-bark mt-2">
              Your orders
            </h1>
          </div>

          {!isLoggedIn && (
            <button
              onClick={() => setIsUserModalOpen(true)}
              className="btn btn-ghost text-xs self-start sm:self-auto"
            >
              Sign in to your account
            </button>
          )}
        </div>

        {/* Guest Order Lookup Section */}
        <div className="mb-10 bg-white rounded-card border border-[color:var(--line)] p-6 sm:p-8 shadow-sm">
          <div className="flex items-center gap-2 mb-2">
            <Search className="h-4 w-4 text-bark-50" />
            <h2 className="font-display text-lg font-medium text-bark">
              Track an order
            </h2>
          </div>
          <p className="text-xs text-bark-50 mb-4">
            Enter your order number from the confirmation note along with your email to view tracking.
          </p>

          <form onSubmit={handleLookup} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-5">
              <input
                type="text"
                placeholder="Order reference (e.g. TRM-48291)"
                value={searchReference}
                onChange={(e) => setSearchReference(e.target.value)}
                className="w-full rounded-soft border border-[color:var(--line)] bg-cream/50 px-3.5 py-2.5 text-sm text-bark placeholder:text-bark-50 focus:border-garden-500 focus:bg-white focus:outline-none transition-colors"
              />
            </div>
            <div className="sm:col-span-5">
              <input
                type="email"
                placeholder="Your email (e.g. arjun@domain.com)"
                value={searchEmail}
                onChange={(e) => setSearchEmail(e.target.value)}
                className="w-full rounded-soft border border-[color:var(--line)] bg-cream/50 px-3.5 py-2.5 text-sm text-bark placeholder:text-bark-50 focus:border-garden-500 focus:bg-white focus:outline-none transition-colors"
              />
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={isSearching}
                className="btn btn-primary w-full py-2.5 text-xs"
              >
                {isSearching ? 'Checking...' : 'Track'}
              </button>
            </div>
          </form>

          {searchError && (
            <div className="mt-4 flex items-center gap-2 rounded-soft bg-red-50 p-3 text-xs text-red-700 border border-red-200">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{searchError}</span>
            </div>
          )}

          {/* Render Searched Order Result */}
          {searchedOrder && (
            <div className="mt-6 pt-6 border-t border-[color:var(--line)]">
              <div className="flex items-center gap-2 mb-4">
                <CheckCircle className="h-4 w-4 text-garden-500" />
                <span className="text-xs font-medium text-garden-600">
                  Order located
                </span>
              </div>
              <RenderOrderCard
                order={searchedOrder}
                addToCart={addToCart}
                setIsCartOpen={setIsCartOpen}
              />
            </div>
          )}
        </div>

        {/* Orders List */}
        <div className="space-y-6">
          <h2 className="font-display text-xl font-medium text-bark">
            Recent orders
          </h2>

          {displayOrders.length === 0 ? (
            <div className="rounded-card border border-[color:var(--line)] bg-white p-12 text-center shadow-sm">
              <h3 className="font-display text-xl font-normal text-bark">
                No orders yet
              </h3>
              <p className="text-xs text-bark-50 mt-2 max-w-sm mx-auto">
                When you order tea from the garden, your dispatch updates and tracking details will appear here.
              </p>
              <Link
                href="/tea"
                className="mt-6 btn btn-primary inline-flex"
              >
                Shop the tea
              </Link>
            </div>
          ) : (
            <div className="space-y-6">
              {displayOrders.map((order) => (
                <RenderOrderCard
                  key={order.id}
                  order={order}
                  addToCart={addToCart}
                  setIsCartOpen={setIsCartOpen}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function RenderOrderCard({
  order,
  addToCart,
  setIsCartOpen,
}: {
  order: Order;
  addToCart: any;
  setIsCartOpen: any;
}) {
  return (
    <div className="rounded-card border border-[color:var(--line)] bg-white p-6 sm:p-8 shadow-sm">
      {/* Order Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-[color:var(--line)] gap-4">
        <div>
          <div className="flex items-center gap-3">
            <span className="font-display text-lg font-medium text-bark">
              Order #{order.orderNumber}
            </span>
            <span className="rounded-full bg-cream-200/80 text-bark-70 px-2.5 py-0.5 text-xs font-medium">
              {order.status}
            </span>
          </div>
          <p className="text-xs text-bark-50 mt-1">
            Placed on {order.date} · Tracking: {order.trackingNumber}
          </p>
        </div>

        <div className="text-left sm:text-right">
          <span className="text-xs text-bark-50 block">Amount</span>
          <span className="font-display text-lg font-medium tabular-nums text-bark">
            ₹{order.total.toLocaleString('en-IN')}
          </span>
        </div>
      </div>

      {/* Progress Status Bar */}
      <div className="py-5 border-b border-[color:var(--line)]">
        <div className="grid grid-cols-4 gap-2 text-center text-xs text-bark-50">
          <div className="text-bark font-medium">
            <div className="h-1 rounded-full bg-garden-500 mb-1.5" />
            <span>Received</span>
          </div>
          <div className={order.status !== 'Order placed' ? 'text-bark font-medium' : ''}>
            <div className={`h-1 rounded-full mb-1.5 ${order.status !== 'Order placed' ? 'bg-garden-500' : 'bg-cream-200'}`} />
            <span>Packed</span>
          </div>
          <div className={order.status === 'In transit' || order.status === 'Delivered' ? 'text-bark font-medium' : ''}>
            <div className={`h-1 rounded-full mb-1.5 ${order.status === 'In transit' || order.status === 'Delivered' ? 'bg-garden-500' : 'bg-cream-200'}`} />
            <span>In transit</span>
          </div>
          <div className={order.status === 'Delivered' ? 'text-bark font-medium' : ''}>
            <div className={`h-1 rounded-full mb-1.5 ${order.status === 'Delivered' ? 'bg-garden-500' : 'bg-cream-200'}`} />
            <span>Delivered</span>
          </div>
        </div>
      </div>

      {/* Order Items */}
      <div className="py-5 space-y-3.5">
        {order.items.map((item, idx) => (
          <div key={idx} className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="relative h-12 w-12 overflow-hidden rounded-soft bg-cream-200 shrink-0">
                {item.product?.photo && (
                  <Image src={item.product.photo} alt="" fill sizes="64px" className="object-cover" />
                )}
              </div>
              <div className="truncate">
                <h4 className="text-sm font-medium text-bark truncate">
                  {item.product?.title || 'Tea Harvest'}
                </h4>
                <span className="text-xs text-bark-50">
                  {item.selectedSize} × {item.quantity}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <span className="tabular-nums text-sm font-medium text-bark">
                ₹{((item.product?.price || 0) * item.quantity).toLocaleString('en-IN')}
              </span>
              {item.product && (
                <button
                  onClick={() => {
                    addToCart(item.product, item.selectedSize, 1);
                    setIsCartOpen(true);
                  }}
                  className="rounded-full border border-[color:var(--line)] px-3 py-1 text-xs text-bark hover:bg-cream-100 transition-colors"
                >
                  Reorder
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Shipping Destination */}
      <div className="pt-4 border-t border-[color:var(--line)] text-xs text-bark-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <span>
          Destination: <strong className="text-bark font-medium">{order.shippingAddress.name}</strong>, {order.shippingAddress.street}, {order.shippingAddress.city} {order.shippingAddress.postalCode}
        </span>
        <span className="text-bark-50">
          Standard tracked courier
        </span>
      </div>
    </div>
  );
}
