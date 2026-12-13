'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import Script from 'next/script';
import { useCart } from '@/context/CartContext';
import { useUser } from '@/context/UserContext';
import { readCheckoutReceipt, saveCheckoutReceipt } from '@/lib/checkoutReceipt';
import type { CheckoutReceipt } from '@/lib/checkoutReceipt';
import {
  CheckCircle,
  Truck,
  ArrowRight,
  Package,
  AlertCircle,
  ShieldCheck,
  Loader2,
} from 'lucide-react';

type PaymentResult = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

type RazorpayConstructor = new (options: {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  image: string;
  order_id: string;
  prefill: { name: string; email: string; contact: string };
  theme: { color: string };
  modal: { ondismiss: () => void };
  handler: (result: PaymentResult) => void;
}) => { open(): void; on(event: string, callback: () => void): void };

export default function CheckoutPage() {
  const { cartItems, subtotal, shipping, discountAmount, discountCode, finalTotal, clearCart, quoteReady, quotedLineTotal } = useCart();
  const { user, accessToken } = useUser();
  const [formData, setFormData] = useState({
    name: user?.name || '', email: user?.email || '', phone: '', street: '', city: '',
    state: 'Karnataka', postalCode: '', country: 'India', packaging: 'eco',
  });

  const [isProcessing, setIsProcessing] = useState(false);
  const submitting = useRef(false);
  const [processingStatus, setProcessingStatus] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<CheckoutReceipt | null>(null);
  const [completedOrder, setCompletedOrder] = useState<{
    orderNumber: string; total: number; trackingNumber: string | null; testMode: boolean;
  } | null>(null);
  const items = cartItems.map((item) => ({
    productId: item.product.id, selectedSize: item.selectedSize, quantity: item.quantity,
  }));
  const bagKey = JSON.stringify([items, discountCode]);
  const [updatedQuote, setUpdatedQuote] = useState<{
    bagKey: string; total: number; subtotal: number; discountAmount: number; shipping: number;
  } | null>(null);
  const quote = updatedQuote?.bagKey === bagKey ? updatedQuote : { total: finalTotal, subtotal, discountAmount, shipping };

  useEffect(() => {
    setReceipt(readCheckoutReceipt());
  }, []);

  useEffect(() => {
    if (user) setFormData((prev) => ({ ...prev, name: prev.name || user.name, email: prev.email || user.email }));
  }, [user]);

  function finish() {
    submitting.current = false;
    setIsProcessing(false);
    setProcessingStatus('');
  }

  function complete(receipt: CheckoutReceipt, total: number, trackingNumber: string | null, testMode: boolean) {
    setCompletedOrder({ orderNumber: receipt.orderReference, total, trackingNumber, testMode });
    try { sessionStorage.removeItem('tirma_checkout_attempt'); } catch {}
    clearCart();
  }

  async function verify(receipt: CheckoutReceipt, payment: PaymentResult, testMode: boolean) {
    setProcessingStatus('Confirming payment...');
    try {
      const response = await fetch('/api/checkout/verify-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...receipt, ...payment }),
      });
      const data = await response.json();
      if (data.status === 'pending' || !response.ok || data.status !== 'paid') {
        setErrorMessage('Payment is not confirmed yet. Use your receipt code to check the order before paying again.');
        return;
      }
      complete(receipt, data.total, data.trackingNumber, testMode);
    } catch {
      setErrorMessage('Payment could not be confirmed. Use your receipt code to check the order before paying again.');
    } finally {
      finish();
    }
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
    setErrorMessage(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cartItems.length || !quoteReady || submitting.current) return;
    const Razorpay = (window as Window & { Razorpay?: RazorpayConstructor }).Razorpay;
    if (!Razorpay) {
      setErrorMessage('The payment form did not load. Refresh the page and try again.');
      return;
    }
    submitting.current = true;
    setIsProcessing(true);
    setProcessingStatus('Preparing payment...');
    setErrorMessage(null);

    try {
      const bootstrap = await fetch('/api/checkout/create-order', { cache: 'no-store' });
      if (!bootstrap.ok) throw new Error('Checkout is temporarily unavailable.');
      const draft = { ...formData, items, discountCode, expectedAmount: Math.round(quote.total * 100) };
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(draft)));
      const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
      const stored = sessionStorage.getItem('tirma_checkout_attempt')?.split(':');
      const idempotencyKey = stored?.[0] === hash && stored[1] ? stored[1] : crypto.randomUUID();
      sessionStorage.setItem('tirma_checkout_attempt', `${hash}:${idempotencyKey}`);

      const response = await fetch('/api/checkout/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
        body: JSON.stringify({ ...draft, idempotencyKey }),
      });
      const order = await response.json();
      if (order.code === 'checkout_expired' || order.code === 'checkout_failed') sessionStorage.removeItem('tirma_checkout_attempt');
      if (order.code === 'quote_changed') {
        setUpdatedQuote({ bagKey, total: order.total, subtotal: order.subtotal, discountAmount: order.discountAmount, shipping: order.shipping });
        throw new Error('Your total changed. Review the new amount before continuing.');
      }
      if (!response.ok || !order.success) throw new Error(order.error || 'Failed to initiate payment.');

      const nextReceipt = { orderReference: order.orderReference, lookupToken: order.lookupToken };
      setReceipt(nextReceipt);
      saveCheckoutReceipt(nextReceipt);
      if (order.status === 'paid') {
        complete(nextReceipt, order.finalTotal, order.trackingNumber, order.testMode);
        finish();
        return;
      }
      if (order.status !== 'ready') throw new Error('This payment is not available to retry. Check the order with your receipt code.');
      setProcessingStatus('Awaiting payment authorization...');
      const checkout = new Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: 'TIRMA Tea Garden',
        description: `Order #${order.orderReference}`,
        image: '/logo.jpeg',
        order_id: order.razorpayOrderId,
        prefill: { name: formData.name, email: formData.email, contact: formData.phone },
        theme: { color: '#33291F' },
        modal: { ondismiss: () => {
          finish();
          setErrorMessage('Payment window closed. Use your receipt code to check the order before paying again.');
        } },
        handler: (result) => { void verify(nextReceipt, result, order.testMode); },
      });
      checkout.on('payment.failed', () => {
        setErrorMessage('The payment attempt failed. Close this window and restart checkout.');
      });
      checkout.open();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to start payment.');
      finish();
    }
  };

  if (completedOrder) {
    return (
      <div className="bg-cream min-h-[75vh] py-16 lg:py-24 flex items-center justify-center">
        <div className="max-w-lg w-full mx-auto px-6">
          <div className="rounded-card border border-[color:var(--line)] bg-white p-8 sm:p-12 text-center shadow-lift">
            <span className="inline-block rounded-full bg-garden-50 px-3.5 py-1 text-xs font-medium text-garden-600 mb-3">
              {completedOrder.testMode
                ? 'Sandbox test order'
                : 'Payment confirmed'}
            </span>

            <h1 className="font-display text-3xl font-normal text-bark">
              Thank you for your order
            </h1>
            <p className="mt-3 text-sm text-bark-70 leading-relaxed">
              {completedOrder.testMode ? 'This test order will not be fulfilled.' : 'We have received your order and are preparing your tea from the latest harvest.'}
            </p>

            {/* Order Details */}
            <div className="my-7 rounded-soft border border-[color:var(--line)] bg-cream-100/70 p-5 text-left text-xs space-y-2.5 text-bark">
              <div className="flex justify-between">
                <span className="text-bark-50">Order number:</span>
                <span className="font-medium tabular-nums">{completedOrder.orderNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-bark-50">Tracking code:</span>
                <span className="text-bark-70 tabular-nums">{completedOrder.trackingNumber || 'Pending dispatch'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-bark-50">Private receipt code:</span>
                <span className="break-all text-right select-all">{receipt?.lookupToken}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-bark-50">Payment:</span>
                <span className={completedOrder.testMode
                  ? 'font-medium text-amber-800'
                  : 'font-medium text-garden-600'}>
                  {completedOrder.testMode
                    ? 'Test mode'
                    : 'Confirmed'}
                </span>
              </div>
              <div className="flex justify-between border-t border-[color:var(--line)] pt-2.5 text-sm font-medium text-bark">
                <span>Total:</span>
                <span className="tabular-nums">₹{completedOrder.total.toLocaleString('en-IN')}</span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-3 justify-center">
              <Link href="/orders" className="btn btn-primary w-full sm:w-auto">
                Track order
              </Link>
              <Link href="/tea" className="btn btn-ghost w-full sm:w-auto">
                Back to shop
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (cartItems.length === 0) {
    return (
      <div className="bg-cream min-h-[60vh] py-20 flex items-center justify-center">
        <div className="rounded-card border border-[color:var(--line)] bg-white p-8 sm:p-12 text-center max-w-md mx-4 shadow-sm">
          <h2 className="font-display text-2xl font-normal text-bark">Your bag is empty</h2>
          <p className="text-sm text-bark-50 mt-2">
            Add some whole leaf tea before heading to checkout.
          </p>
          <Link href="/tea" className="btn btn-primary mt-6">
            Browse the tea
          </Link>
        </div>
      </div>
    );
  }

  return (
    <>
      <Script
        src="https://checkout.razorpay.com/v1/checkout.js"
      />

      <div className="bg-cream min-h-screen py-10 lg:py-16">
        <div className="max-w-5xl mx-auto px-6 sm:px-10 lg:px-16">
          <div className="mb-8 pb-4 border-b border-[color:var(--line)]">
            <p className="eyebrow">Checkout</p>
            <h1 className="font-display text-3xl sm:text-4xl font-normal text-bark mt-2">
              Shipping &amp; payment
            </h1>
          </div>

          {errorMessage && (
            <div className="mb-6 flex items-start gap-3 rounded-soft bg-red-50 border border-red-200 p-4 text-xs text-red-800">
              <AlertCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
              <div>
                <strong className="block font-medium">Notice</strong>
                <span>{errorMessage}</span>
              </div>
            </div>
          )}

          {receipt && (
            <div className="mb-6 rounded-soft border border-[color:var(--line)] bg-white p-4 text-xs text-bark">
              <Link href="/orders" className="font-medium underline">Check order {receipt.orderReference}</Link>
              <p className="mt-1">Keep this private receipt code: <span className="break-all select-all">{receipt.lookupToken}</span></p>
            </div>
          )}

          <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10">
            {/* Left Column: Delivery Details */}
            <div className="lg:col-span-7 space-y-6">
              <div className="rounded-card border border-[color:var(--line)] bg-white p-6 sm:p-8 shadow-sm">
                <h2 className="font-display text-lg font-medium text-bark mb-4 pb-3 border-b border-[color:var(--line)]">
                  Delivery address
                </h2>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block text-xs font-medium text-bark mb-1.5">
                      Full name *
                    </label>
                    <input
                      type="text"
                      required
                      name="name"
                      value={formData.name}
                      onChange={handleChange}
                      placeholder="e.g. Ananya Sen"
                      disabled={isProcessing}
                      className="w-full rounded-soft border border-[color:var(--line)] bg-cream/50 px-3.5 py-2.5 text-sm text-bark placeholder:text-bark-50 focus:border-garden-500 focus:bg-white focus:outline-none transition-colors"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-bark mb-1.5">
                      Email address *
                    </label>
                    <input
                      type="email"
                      required
                      name="email"
                      value={formData.email}
                      onChange={handleChange}
                      placeholder="e.g. ananya@domain.com"
                      disabled={isProcessing}
                      className="w-full rounded-soft border border-[color:var(--line)] bg-cream/50 px-3.5 py-2.5 text-sm text-bark placeholder:text-bark-50 focus:border-garden-500 focus:bg-white focus:outline-none transition-colors"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-bark mb-1.5">
                      Phone number (for courier tracking) *
                    </label>
                    <input
                      type="tel"
                      required
                      name="phone"
                      value={formData.phone}
                      onChange={handleChange}
                      placeholder="e.g. 9876543210"
                      disabled={isProcessing}
                      className="w-full rounded-soft border border-[color:var(--line)] bg-cream/50 px-3.5 py-2.5 text-sm text-bark placeholder:text-bark-50 focus:border-garden-500 focus:bg-white focus:outline-none transition-colors"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-bark mb-1.5">
                      Street address &amp; landmark *
                    </label>
                    <input
                      type="text"
                      required
                      name="street"
                      value={formData.street}
                      onChange={handleChange}
                      placeholder="House / Flat no., street, landmark"
                      disabled={isProcessing}
                      className="w-full rounded-soft border border-[color:var(--line)] bg-cream/50 px-3.5 py-2.5 text-sm text-bark placeholder:text-bark-50 focus:border-garden-500 focus:bg-white focus:outline-none transition-colors"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-bark mb-1.5">
                      City *
                    </label>
                    <input
                      type="text"
                      required
                      name="city"
                      value={formData.city}
                      onChange={handleChange}
                      placeholder="e.g. Bengaluru"
                      disabled={isProcessing}
                      className="w-full rounded-soft border border-[color:var(--line)] bg-cream/50 px-3.5 py-2.5 text-sm text-bark placeholder:text-bark-50 focus:border-garden-500 focus:bg-white focus:outline-none transition-colors"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-bark mb-1.5">
                      State *
                    </label>
                    <input
                      type="text"
                      required
                      name="state"
                      value={formData.state}
                      onChange={handleChange}
                      placeholder="e.g. Karnataka"
                      disabled={isProcessing}
                      className="w-full rounded-soft border border-[color:var(--line)] bg-cream/50 px-3.5 py-2.5 text-sm text-bark placeholder:text-bark-50 focus:border-garden-500 focus:bg-white focus:outline-none transition-colors"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-bark mb-1.5">
                      PIN code (6 digits) *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={6}
                      name="postalCode"
                      value={formData.postalCode}
                      onChange={handleChange}
                      placeholder="560001"
                      disabled={isProcessing}
                      className="w-full rounded-soft border border-[color:var(--line)] bg-cream/50 px-3.5 py-2.5 text-sm text-bark placeholder:text-bark-50 focus:border-garden-500 focus:bg-white focus:outline-none transition-colors"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-bark mb-1.5">
                      Country
                    </label>
                    <input
                      type="text"
                      disabled
                      value="India"
                      className="w-full rounded-soft border border-[color:var(--line)] bg-cream-200/50 px-3.5 py-2.5 text-sm text-bark-50 cursor-not-allowed"
                    />
                  </div>
                </div>
              </div>

              {/* Packaging Preference */}
              <div className="rounded-card border border-[color:var(--line)] bg-white p-6 sm:p-8 shadow-sm">
                <h2 className="font-display text-lg font-medium text-bark mb-3 pb-3 border-b border-[color:var(--line)]">
                  Packing
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <label
                    className={`rounded-soft p-4 border cursor-pointer transition-colors ${
                      formData.packaging === 'eco'
                        ? 'border-garden-500 bg-garden-50/50'
                        : 'border-[color:var(--line)] bg-cream/40 hover:bg-cream/70'
                    }`}
                  >
                    <input
                      type="radio"
                      name="packaging"
                      value="eco"
                      checked={formData.packaging === 'eco'}
                      onChange={handleChange}
                      disabled={isProcessing}
                      className="mr-2 text-garden-500 focus:ring-garden-500"
                    />
                    <strong className="text-bark font-medium">Zero-plastic eco box</strong>
                    <p className="text-bark-70 text-xs mt-1">Recycled pulp cartons sealed with natural water gum.</p>
                  </label>

                  <label
                    className={`rounded-soft p-4 border cursor-pointer transition-colors ${
                      formData.packaging === 'gift'
                        ? 'border-garden-500 bg-garden-50/50'
                        : 'border-[color:var(--line)] bg-cream/40 hover:bg-cream/70'
                    }`}
                  >
                    <input
                      type="radio"
                      name="packaging"
                      value="gift"
                      checked={formData.packaging === 'gift'}
                      onChange={handleChange}
                      disabled={isProcessing}
                      className="mr-2 text-garden-500 focus:ring-garden-500"
                    />
                    <strong className="text-bark font-medium">Gift wrapping</strong>
                    <p className="text-bark-70 text-xs mt-1">Wrapped in handmade paper with wax seal.</p>
                  </label>
                </div>
              </div>

              {/* Payment Gateway Info */}
              <div className="rounded-card border border-[color:var(--line)] bg-white p-6 sm:p-8 shadow-sm">
                <h2 className="font-display text-lg font-medium text-bark mb-3 pb-3 border-b border-[color:var(--line)]">
                  Payment
                </h2>

                <div className="rounded-soft bg-cream-100/70 border border-[color:var(--line)] p-4 text-xs text-bark space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-medium flex items-center gap-1.5">
                      <ShieldCheck className="h-4 w-4 text-garden-500" />
                      UPI, Cards &amp; NetBanking (Razorpay)
                    </span>
                    <span className="text-xs text-bark-50">
                      256-bit secure
                    </span>
                  </div>

                  <p className="text-xs text-bark-70 leading-relaxed">
                    Clicking pay opens the secure Razorpay modal. All major UPI apps (Google Pay, PhonePe, Paytm), credit/debit cards, and NetBanking are supported.
                  </p>
                </div>
              </div>
            </div>

            {/* Right Column: Order Summary */}
            <div className="lg:col-span-5">
              <div className="rounded-card border border-[color:var(--line)] bg-white p-6 sm:p-8 shadow-sm sticky top-24">
                <h3 className="font-display text-xl font-medium text-bark mb-4 pb-3 border-b border-[color:var(--line)]">
                  Your bag ({cartItems.length})
                </h3>

                <div className="max-h-64 overflow-y-auto space-y-3 pr-1 mb-5">
                  {cartItems.map((item) => {
                    const total = quotedLineTotal(item.product, item.selectedSize);
                    return (
                    <div key={`${item.product.id}-${item.selectedSize}`} className="flex items-center gap-3">
                      <div className="relative h-12 w-12 overflow-hidden rounded-soft bg-cream-200 shrink-0">
                        {item.product.photo && (
                          <Image src={item.product.photo} alt="" fill sizes="80px" className="object-cover" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <h4 className="text-xs font-medium text-bark truncate">
                          {item.product.title}
                        </h4>
                        <span className="text-xs text-bark-50">
                          {item.selectedSize} × {item.quantity}
                        </span>
                      </div>
                      <span className="tabular-nums text-xs font-medium text-bark shrink-0">
                        {total === undefined ? '—' : `₹${total.toLocaleString('en-IN')}`}
                      </span>
                    </div>
                    );
                  })}
                </div>

                {/* Price Calculations in INR */}
                <div className="space-y-2 text-xs text-bark-70 border-t border-[color:var(--line)] pt-4 mb-6">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span className="tabular-nums font-medium text-bark">{quoteReady ? `₹${quote.subtotal.toLocaleString('en-IN')}` : '—'}</span>
                  </div>
                  {quote.discountAmount > 0 && (
                    <div className="flex justify-between text-clay-400">
                      <span>Voucher ({discountCode})</span>
                      <span className="tabular-nums">-₹{quote.discountAmount.toLocaleString('en-IN')}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>Delivery</span>
                    <span className="font-medium text-bark">
                      {!quoteReady ? '—' : quote.shipping === 0 ? <span className="text-garden-500">Free</span> : <span className="tabular-nums">₹{quote.shipping.toLocaleString('en-IN')}</span>}
                    </span>
                  </div>
                  <div className="border-t border-[color:var(--line)] pt-3 flex justify-between text-base font-medium text-bark">
                    <span>Total</span>
                    <span className="font-display text-xl tabular-nums">{quoteReady ? `₹${quote.total.toLocaleString('en-IN')}` : '—'}</span>
                  </div>
                </div>

                {/* Submit CTA */}
                <button
                  type="submit"
                  disabled={isProcessing || !quoteReady}
                  className="btn btn-primary w-full py-3.5 text-sm"
                >
                  {isProcessing ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin text-cream" />
                      <span>{processingStatus || 'Processing...'}</span>
                    </>
                  ) : (
                    <span>{quoteReady ? `Pay ₹${quote.total.toLocaleString('en-IN')}` : 'Waiting for an available quote'}</span>
                  )}
                </button>

                <div className="mt-4 text-center">
                  <span className="text-xs text-bark-50">
                    Harvest month on every pack · Shipped across India
                  </span>
                </div>
              </div>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}
