'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { CartItem, Product } from '@/types';
import type { StoreQuote } from '@/lib/storeQuote';

/**
 * Each pack size carries its own price, so a 500 g refill is not billed at the
 * 100 g rate. Falls back to the product's base price if a size goes missing
 * (e.g. an old cart restored from localStorage after a catalogue change).
 */
export const unitPrice = (product: Product, sizeLabel: string): number =>
  product.packageSizes.find((s) => s.label === sizeLabel)?.price ?? product.price;

interface CartContextType {
  cartItems: CartItem[];
  addToCart: (product: Product, size?: string, quantity?: number) => void;
  removeFromCart: (productId: string, size: string) => void;
  updateQuantity: (productId: string, size: string, delta: number) => void;
  clearCart: () => void;
  isCartOpen: boolean;
  setIsCartOpen: (isOpen: boolean) => void;
  totalItems: number;
  subtotal: number;
  shipping: number;
  discountCode: string;
  discountAmount: number;
  applyDiscountCode: (code: string) => Promise<{ success: boolean; message: string }>;
  quoteReady: boolean;
  quotedUnitPrice: (product: Product, size: string) => number;
  removeDiscountCode: () => void;
  finalTotal: number;
  freeShippingThreshold: number;
  amountNeededForFreeShipping: number;
  notificationMessage: string | null;
  clearNotification: () => void;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

async function requestQuote(items: string, code: string, signal?: AbortSignal): Promise<StoreQuote> {
  const response = await fetch('/api/checkout/quote', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
    body: JSON.stringify({ items: JSON.parse(items), code }),
  });
  if (!response.ok) throw new Error('The bag could not be priced.');
  return response.json();
}

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [discountCode, setDiscountCode] = useState('');
  const [serverQuote, setServerQuote] = useState<{ key: string; data: StoreQuote } | null>(null);
  const [notificationMessage, setNotificationMessage] = useState<string | null>(null);
  const items = JSON.stringify(cartItems.map((item) => ({
    productId: item.product.id, selectedSize: item.selectedSize, quantity: item.quantity,
  })));
  const quoteKey = JSON.stringify([items, discountCode]);
  const quote = serverQuote?.key === quoteKey ? serverQuote.data : null;

  useEffect(() => {
    if (items === '[]') return;
    const controller = new AbortController();
    requestQuote(items, discountCode, controller.signal).then((data) =>
      setServerQuote({ key: quoteKey, data })).catch(() => {});
    return () => controller.abort();
  }, [items, discountCode, quoteKey]);

  useEffect(() => {
    try {
      const savedCart = localStorage.getItem('tirma_cart');
      if (savedCart) {
        setCartItems(JSON.parse(savedCart));
      }
      const savedDiscount = localStorage.getItem('tirma_discount');
      if (savedDiscount) {
        const parsed = JSON.parse(savedDiscount);
        setDiscountCode(parsed.code);
      }
    } catch (e) {
      console.error('Error loading cart from localStorage', e);
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('tirma_cart', JSON.stringify(cartItems));
    } catch (e) {
      console.error('Error saving cart to localStorage', e);
    }
  }, [cartItems]);

  const showNotification = (msg: string) => {
    setNotificationMessage(msg);
    setTimeout(() => {
      setNotificationMessage((prev) => (prev === msg ? null : prev));
    }, 3500);
  };

  const clearNotification = () => setNotificationMessage(null);

  const addToCart = (product: Product, size?: string, quantity: number = 1) => {
    const selectedSize = size || product.packageSizes[0]?.label || 'Standard';

    setCartItems((prevItems) => {
      const existingIndex = prevItems.findIndex(
        (item) => item.product.id === product.id && item.selectedSize === selectedSize
      );

      if (existingIndex > -1) {
        const updated = [...prevItems];
        updated[existingIndex] = {
          ...updated[existingIndex],
          quantity: updated[existingIndex].quantity + quantity,
        };
        return updated;
      } else {
        return [...prevItems, { product, selectedSize, quantity }];
      }
    });

    showNotification(`${product.title} — ${selectedSize} added`);
  };

  const removeFromCart = (productId: string, size: string) => {
    setCartItems((prevItems) =>
      prevItems.filter(
        (item) => !(item.product.id === productId && item.selectedSize === size)
      )
    );
  };

  const updateQuantity = (productId: string, size: string, delta: number) => {
    setCartItems((prevItems) => {
      return prevItems
        .map((item) => {
          if (item.product.id === productId && item.selectedSize === size) {
            const newQty = item.quantity + delta;
            return newQty > 0 ? { ...item, quantity: newQty } : null;
          }
          return item;
        })
        .filter(Boolean) as CartItem[];
    });
  };

  const clearCart = () => {
    setCartItems([]);
    setDiscountCode('');
    localStorage.removeItem('tirma_cart');
    localStorage.removeItem('tirma_discount');
  };

  const applyDiscountCode = async (code: string) => {
    const cleanCode = code.trim().toUpperCase();
    try {
      const data = await requestQuote(items, cleanCode);
      if (!data.discountCode) return { success: false, message: 'That code is not available for this bag.' };
      setDiscountCode(cleanCode);
      localStorage.setItem('tirma_discount', JSON.stringify({ code: cleanCode }));
      setServerQuote({ key: JSON.stringify([items, cleanCode]), data });
      return { success: true, message: 'Voucher applied to your order.' };
    } catch {
      return { success: false, message: 'The voucher could not be checked. Try again.' };
    }
  };

  const removeDiscountCode = () => {
    setDiscountCode('');
    localStorage.removeItem('tirma_discount');
  };

  const totalItems = cartItems.reduce((acc, item) => acc + item.quantity, 0);

  const subtotal = quote?.subtotal ?? 0;
  const discountAmount = quote?.discountAmount ?? 0;
  const shipping = quote?.shippingFee ?? 0;
  const finalTotal = quote?.finalTotal ?? 0;
  const freeShippingThreshold = quote?.freeShippingThreshold ?? 0;
  const amountNeededForFreeShipping = Math.max(0, freeShippingThreshold - (subtotal - discountAmount));

  return (
    <CartContext.Provider
      value={{
        cartItems,
        addToCart,
        removeFromCart,
        updateQuantity,
        clearCart,
        isCartOpen,
        setIsCartOpen,
        totalItems,
        subtotal,
        shipping,
        discountCode,
        discountAmount,
        applyDiscountCode,
        quoteReady: quote !== null,
        quotedUnitPrice: (product, size) => quote?.items.find((item) =>
          item.productId === product.id && item.selectedSize === size)?.unitPrice ?? unitPrice(product, size),
        removeDiscountCode,
        finalTotal,
        freeShippingThreshold,
        amountNeededForFreeShipping,
        notificationMessage,
        clearNotification,
      }}
    >
      {children}
    </CartContext.Provider>
  );
};

export const useCart = () => {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
};
