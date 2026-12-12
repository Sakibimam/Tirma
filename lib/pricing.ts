import { productsData } from '@/lib/teaData';
import { Product } from '@/types';

export const FREE_SHIPPING_THRESHOLD = 1499; // Free shipping on ₹1,499+
export const STANDARD_SHIPPING_FEE = 120; // ₹120 delivery across India
const MAX_CART_UNITS = 50;

export interface RawCartItemInput {
  productId: string;
  selectedSize: string;
  quantity: number;
}

export interface ValidatedOrderItem {
  productId: string;
  productTitle: string;
  selectedSize: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
}

export interface OrderCalculationResult {
  items: ValidatedOrderItem[];
  subtotal: number;
  discountCode: string | null;
  discountAmount: number;
  shippingFee: number;
  finalTotal: number;
}

/**
 * Authoritative server-side price lookup.
 * Never trust client prices, discounts, shipping, or totals.
 */
export function getAuthoritativeUnitPrice(product: Product, sizeLabel: string): number {
  const matchingSize = product.packageSizes.find((s) => s.label === sizeLabel);
  if (!matchingSize) throw new Error(`Choose an available pack size for ${product.title}.`);
  return matchingSize.price;
}

/**
 * Validates cart items against the trusted catalogue and computes final totals.
 */
export function calculateAuthoritativeOrder(
  rawItems: RawCartItemInput[],
  rawDiscountCode?: string | null
): OrderCalculationResult {
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > MAX_CART_UNITS) {
    throw new Error('Order bag is empty or invalid.');
  }

  const validatedItems: ValidatedOrderItem[] = [];
  let subtotal = 0;
  let units = 0;

  for (const item of rawItems) {
    if (!item || typeof item.productId !== 'string' || item.productId.length > 100) {
      throw new Error('Invalid item: product ID is required.');
    }

    const product = productsData.find((p) => p.id === item.productId);
    if (!product) {
      throw new Error(`Product not found in garden catalogue: ${item.productId}`);
    }

    if (!product.inStock || product.isUpcoming) {
      throw new Error(`Product is currently unavailable: ${product.title}`);
    }

    if (typeof item.selectedSize !== 'string' || item.selectedSize.length > 100) {
      throw new Error('Select a pack size for each product.');
    }
    const size = item.selectedSize.trim();

    const qty = item.quantity;
    if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1 || units + qty > MAX_CART_UNITS) {
      throw new Error(`Order up to ${MAX_CART_UNITS} packs at a time.`);
    }
    units += qty;

    const unitPrice = getAuthoritativeUnitPrice(product, size);
    const itemTotal = unitPrice * qty;

    validatedItems.push({
      productId: product.id,
      productTitle: product.title,
      selectedSize: size,
      quantity: qty,
      unitPrice,
      totalPrice: itemTotal,
    });

    subtotal += itemTotal;
  }

  // Discount calculation
  let discountCode: string | null = null;
  let discountAmount = 0;

  if (rawDiscountCode && typeof rawDiscountCode === 'string') {
    const clean = rawDiscountCode.trim().toUpperCase();
    if (clean === 'FIRSTFLUSH' || clean === 'TIRMA10') {
      discountCode = clean;
      discountAmount = Math.round((subtotal * 10) / 100);
    } else if (clean === 'HARVEST20') {
      discountCode = clean;
      discountAmount = Math.round((subtotal * 20) / 100);
    }
  }

  const subtotalAfterDiscount = Math.max(0, subtotal - discountAmount);
  const shippingFee =
    subtotalAfterDiscount >= FREE_SHIPPING_THRESHOLD || subtotalAfterDiscount === 0
      ? 0
      : STANDARD_SHIPPING_FEE;

  const finalTotal = subtotalAfterDiscount + shippingFee;

  return {
    items: validatedItems,
    subtotal,
    discountCode,
    discountAmount,
    shippingFee,
    finalTotal,
  };
}
