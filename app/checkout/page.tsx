'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import Script from 'next/script';
import { useRouter } from 'next/navigation';
import { useCart } from '@/context/CartContext';
import { useUser } from '@/context/UserContext';
import { Order } from '@/types';
import {
  CheckCircle,
  Truck,
  ArrowRight,
  Package,
  AlertCircle,
  ShieldCheck,
  Loader2,
} from 'lucide-react';

export default function CheckoutPage() {
  const router = useRouter();
  const { cartItems, subtotal, shipping, discountAmount, discountCode, finalTotal, clearCart } = useCart();
  const { user, addOrder } = useUser();

  const [formData, setFormData] = useState({
    name: user?.name || '',
    email: user?.email || '',
    phone: '',
    street: '',
    city: '',
    state: 'Karnataka',
    postalCode: '',
    country: 'India',
    packaging: 'eco',
  });

  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStatus, setProcessingStatus] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [completedOrder, setCompletedOrder] = useState<Order | null>(null);
  const [isRazorpayLoaded, setIsRazorpayLoaded] = useState(false);
  const [checkoutIdempotencyKey] = useState(() =>
    typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `chk_${Date.now()}`
  );

  // Sync user details when user logs in
  useEffect(() => {
    if (user) {
      setFormData((prev) => ({
        ...prev,
        name: prev.name || user.name || '',
        email: prev.email || user.email || '',
      }));
    }
  }, [user]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
    if (errorMessage) setErrorMessage(null);
  };

  const handlePaymentSuccess = async (
    orderRef: string,
    lookupToken: string,
    razorpayOrderId: string,
    razorpayPaymentId: string,
    razorpaySignature: string,
    serverOrder: any
  ) => {
    setProcessingStatus('Confirming payment...');
    try {
      const verifyRes = await fetch('/api/checkout/verify-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderReference: orderRef,
          lookupToken,
          razorpay_order_id: razorpayOrderId,
          razorpay_payment_id: razorpayPaymentId,
          razorpay_signature: razorpaySignature,
          orderDetails: {
            subtotal,
            discountAmount,
            shipping,
            finalTotal,
            packaging: formData.packaging,
            trackingNumber: serverOrder.trackingNumber,
            shippingAddress: {
              name: formData.name,
              email: formData.email,
              phone: formData.phone,
              street: formData.street,
              city: formData.city,
              state: formData.state,
              postalCode: formData.postalCode,
              country: formData.country,
            },
            items: [...cartItems],
          },
        }),
      });

      const verifyData = await verifyRes.json();

      if (!verifyRes.ok || !verifyData.success) {
        throw new Error(verifyData.error || 'Payment signature verification failed.');
      }

      const isSimulated = Boolean(verifyData.isSimulated || verifyData.status === 'simulated_test');

      const confirmedOrder: Order = {
        id: serverOrder.dbOrderId ? `ord-${serverOrder.dbOrderId}` : `ord-${orderRef}`,
        orderNumber: orderRef,
        date: new Date().toLocaleDateString('en-IN', {
          month: 'long',
          day: 'numeric',
          year: 'numeric',
        }),
        status: (isSimulated ? 'simulated_test' : 'Order placed') as any,
        total: verifyData.total || finalTotal,
        trackingNumber: verifyData.trackingNumber || serverOrder.trackingNumber,
        shippingAddress: {
          name: formData.name,
          street: formData.street,
          city: formData.city,
          postalCode: formData.postalCode,
          country: formData.country,
        },
        items: [...cartItems],
      };
      (confirmedOrder as any).isSimulated = isSimulated;

      addOrder(confirmedOrder);
      setCompletedOrder(confirmedOrder);
      clearCart();
    } catch (err: any) {
      console.error('Verification error:', err);
      setErrorMessage(err.message || 'Payment verification encountered an issue. Contact support.');
    } finally {
      setIsProcessing(false);
      setProcessingStatus('');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cartItems.length === 0) return;

    // Client validation
    if (!formData.name.trim()) {
      setErrorMessage('Please enter your full name for consignment dispatch.');
      return;
    }
    if (!formData.email.trim() || !formData.email.includes('@')) {
      setErrorMessage('Please provide a valid email address for consignment tracking.');
      return;
    }
    if (!formData.street.trim()) {
      setErrorMessage('Please enter your street address.');
      return;
    }
    if (!formData.city.trim()) {
      setErrorMessage('Please enter your delivery city.');
      return;
    }
    if (!formData.postalCode.trim() || !/^\d{6}$/.test(formData.postalCode.trim())) {
      setErrorMessage('Please enter a valid 6-digit Indian PIN code.');
      return;
    }

    setIsProcessing(true);
    setProcessingStatus('Securing harvest batch & creating payment order...');
    setErrorMessage(null);

    try {
      // 1. Create order on the server (Server calculates authoritative pricing)
      const createRes = await fetch('/api/checkout/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name,
          email: formData.email,
          phone: formData.phone,
          street: formData.street,
          city: formData.city,
          state: formData.state,
          postalCode: formData.postalCode,
          packaging: formData.packaging,
          discountCode: discountCode || undefined,
          idempotencyKey: checkoutIdempotencyKey,
          items: cartItems.map((item) => ({
            productId: item.product.id,
            selectedSize: item.selectedSize,
            quantity: item.quantity,
          })),
        }),
      });

      const orderData = await createRes.json();

      if (!createRes.ok || !orderData.success) {
        throw new Error(orderData.error || 'Failed to initiate order.');
      }

      const {
        orderReference,
        lookupToken,
        razorpayOrderId,
        amount,
        currency,
        keyId,
        isLiveGateway,
      } = orderData;

      // 2. If Razorpay SDK is available and live gateway is configured
      if (typeof window !== 'undefined' && (window as any).Razorpay && isLiveGateway) {
        setProcessingStatus('Awaiting payment authorization...');

        const options = {
          key: keyId,
          amount: amount,
          currency: currency || 'INR',
          name: 'TIRMA Tea Garden',
          description: `Order #${orderReference}`,
          image: '/logo.jpeg',
          order_id: razorpayOrderId,
          prefill: {
            name: formData.name,
            email: formData.email,
            contact: formData.phone || '',
          },
          theme: {
            color: '#33291F',
          },
          modal: {
            ondismiss: function () {
              setIsProcessing(false);
              setProcessingStatus('');
              setErrorMessage('Payment cancelled. Your bag items remain preserved.');
            },
          },
          handler: function (response: any) {
            handlePaymentSuccess(
              orderReference,
              lookupToken,
              response.razorpay_order_id,
              response.razorpay_payment_id,
              response.razorpay_signature,
              orderData
            );
          },
        };

        const rzp = new (window as any).Razorpay(options);
        rzp.on('payment.failed', function (resp: any) {
          setIsProcessing(false);
          setProcessingStatus('');
          setErrorMessage(
            `Payment declined: ${resp.error?.description || resp.error?.reason || 'Transaction could not be authorized.'}`
          );
        });
        rzp.open();
      } else if (orderData.isSimulated) {
        // Development Sandbox Mode: Explicitly simulated test authorization
        setProcessingStatus('Processing test payment...');
        setTimeout(() => {
          handlePaymentSuccess(
            orderReference,
            lookupToken,
            razorpayOrderId,
            `pay_dev_sim_${Math.floor(100000 + Math.random() * 900000)}`,
            'simulated_dev_signature',
            orderData
          );
        }, 1000);
      } else {
        setIsProcessing(false);
        setProcessingStatus('');
        setErrorMessage('Online payment gateway is not configured. Please contact support.');
      }
    } catch (err: any) {
      console.error('Order checkout error:', err);
      setIsProcessing(false);
      setProcessingStatus('');
      setErrorMessage(err.message || 'An unexpected error occurred during checkout.');
    }
  };

  if (completedOrder) {
    return (
      <div className="bg-cream min-h-[75vh] py-16 lg:py-24 flex items-center justify-center">
        <div className="max-w-lg w-full mx-auto px-6">
          <div className="rounded-card border border-[color:var(--line)] bg-white p-8 sm:p-12 text-center shadow-lift">
            <span className="inline-block rounded-full bg-garden-50 px-3.5 py-1 text-xs font-medium text-garden-600 mb-3">
              {((completedOrder as any).isSimulated || completedOrder.status === 'simulated_test')
                ? 'Sandbox test order'
                : 'Payment confirmed'}
            </span>

            <h1 className="font-display text-3xl font-normal text-bark">
              Thank you for your order
            </h1>
            <p className="mt-3 text-sm text-bark-70 leading-relaxed">
              We have received your order and are preparing your tea from the latest harvest.
            </p>

            {((completedOrder as any).isSimulated || completedOrder.status === 'simulated_test') && (
              <div className="mt-5 rounded-soft bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-900 text-left">
                <strong className="block font-medium mb-0.5">Development test order</strong>
                <span>Simulated payment mode. No real charge was made.</span>
              </div>
            )}

            {/* Order Details */}
            <div className="my-7 rounded-soft border border-[color:var(--line)] bg-cream-100/70 p-5 text-left text-xs space-y-2.5 text-bark">
              <div className="flex justify-between">
                <span className="text-bark-50">Order number:</span>
                <span className="font-medium tabular-nums">{completedOrder.orderNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-bark-50">Tracking code:</span>
                <span className="text-bark-70 tabular-nums">{completedOrder.trackingNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-bark-50">Destination:</span>
                <span>
                  {completedOrder.shippingAddress.name}, {completedOrder.shippingAddress.city}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-bark-50">Payment:</span>
                <span className={((completedOrder as any).isSimulated || completedOrder.status === 'simulated_test')
                  ? 'font-medium text-amber-800'
                  : 'font-medium text-garden-600'}>
                  {((completedOrder as any).isSimulated || completedOrder.status === 'simulated_test')
                    ? 'Simulated test'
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
        onLoad={() => setIsRazorpayLoaded(true)}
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
                  {cartItems.map((item) => (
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
                        ₹{(item.product.price * item.quantity).toLocaleString('en-IN')}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Price Calculations in INR */}
                <div className="space-y-2 text-xs text-bark-70 border-t border-[color:var(--line)] pt-4 mb-6">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span className="tabular-nums font-medium text-bark">₹{subtotal.toLocaleString('en-IN')}</span>
                  </div>
                  {discountAmount > 0 && (
                    <div className="flex justify-between text-clay-400">
                      <span>Voucher ({discountCode})</span>
                      <span className="tabular-nums">-₹{discountAmount.toLocaleString('en-IN')}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>Delivery</span>
                    <span className="font-medium text-bark">
                      {shipping === 0 ? <span className="text-garden-500">Free</span> : <span className="tabular-nums">₹{shipping.toLocaleString('en-IN')}</span>}
                    </span>
                  </div>
                  <div className="border-t border-[color:var(--line)] pt-3 flex justify-between text-base font-medium text-bark">
                    <span>Total</span>
                    <span className="font-display text-xl tabular-nums">₹{finalTotal.toLocaleString('en-IN')}</span>
                  </div>
                </div>

                {/* Submit CTA */}
                <button
                  type="submit"
                  disabled={isProcessing}
                  className="btn btn-primary w-full py-3.5 text-sm"
                >
                  {isProcessing ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin text-cream" />
                      <span>{processingStatus || 'Processing...'}</span>
                    </>
                  ) : (
                    <span>Pay ₹{finalTotal.toLocaleString('en-IN')}</span>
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
