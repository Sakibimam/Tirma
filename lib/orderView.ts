export function orderView(order: {
  id: number; order_reference: string; created_at: string; total_amount: number;
  payment_status: string; fulfillment_status: string; tracking_number: string | null;
  customer_name: string; shipping_address: string; city: string; postal_code: string;
}, items: { product_id: string; product_name: string; selected_size: string; quantity: number; unit_price: number }[]) {
  const fulfillmentLabels: Record<string, string> = {
    packed: 'Packed at source', in_transit: 'In transit', delivered: 'Delivered',
  };
  const paymentLabels: Record<string, string> = { refunded: 'Refunded', expired: 'Checkout expired', failed: 'Payment failed' };
  const status = order.payment_status === 'paid' ? fulfillmentLabels[order.fulfillment_status] ?? 'Order placed'
    : paymentLabels[order.payment_status] ?? 'Pending payment';
  return {
    id: String(order.id), orderNumber: order.order_reference, date: new Date(order.created_at).toLocaleDateString('en-IN'),
    status, paymentStatus: order.payment_status, total: Number(order.total_amount), trackingNumber: order.tracking_number,
    shippingAddress: {
      name: order.customer_name, street: order.shipping_address, city: order.city,
      postalCode: order.postal_code, country: 'India',
    },
    items: items.map((item) => ({
      productId: item.product_id, productTitle: item.product_name, selectedSize: item.selected_size,
      quantity: item.quantity, unitPrice: Number(item.unit_price),
    })),
  };
}
