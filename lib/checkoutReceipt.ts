export interface CheckoutReceipt {
  orderReference: string;
  lookupToken: string;
}

const RECEIPT_KEY = 'tirma_checkout_receipt';

export function readCheckoutReceipt(): CheckoutReceipt | null {
  try {
    const raw = sessionStorage.getItem(RECEIPT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveCheckoutReceipt(receipt: CheckoutReceipt) {
  try { sessionStorage.setItem(RECEIPT_KEY, JSON.stringify(receipt)); } catch {}
}
