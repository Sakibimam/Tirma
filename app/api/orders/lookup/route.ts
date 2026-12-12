import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/server';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const orderReference = (body.orderReference || '').trim();
    const email = (body.email || '').trim().toLowerCase();
    const lookupToken = (body.lookupToken || '').trim();

    // Must provide either lookupToken OR (orderReference + customerEmail)
    if (!lookupToken && (!orderReference || !email)) {
      return NextResponse.json(
        { error: 'Please provide both your Consignment Reference and Email Address to look up your order.' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return NextResponse.json(
        { error: 'Database is not currently configured. Please check back shortly.' },
        { status: 503 }
      );
    }

    let query = supabase.from('orders').select('*');

    if (lookupToken) {
      query = query.eq('lookup_token', lookupToken);
    } else {
      query = query
        .eq('order_reference', orderReference)
        .ilike('customer_email', email);
    }

    const { data: order, error } = await query.maybeSingle();

    if (error || !order) {
      return NextResponse.json(
        { error: 'No consignment matching those details was found. Please verify your reference number and email.' },
        { status: 404 }
      );
    }

    // Fetch associated order items
    const { data: items } = await supabase
      .from('order_items')
      .select('*')
      .eq('order_id', order.id);

    return NextResponse.json({
      success: true,
      order: {
        id: String(order.id),
        orderNumber: order.order_reference,
        date: new Date(order.created_at).toLocaleDateString('en-IN', {
          month: 'long',
          day: 'numeric',
          year: 'numeric',
        }),
        status: order.fulfillment_status === 'pending'
          ? (order.payment_status === 'paid' ? 'Order placed' : 'Pending payment')
          : order.fulfillment_status,
        paymentStatus: order.payment_status,
        total: Number(order.total_amount),
        trackingNumber: order.tracking_number || `TRMA-${order.order_reference}-IND`,
        shippingAddress: {
          name: order.customer_name,
          street: order.shipping_address,
          city: order.city,
          state: order.state,
          postalCode: order.postal_code,
          country: 'India',
        },
        items: (items || []).map((i) => ({
          productTitle: i.product_name,
          selectedSize: i.selected_size,
          quantity: i.quantity,
          unitPrice: Number(i.unit_price),
          totalPrice: Number(i.unit_price) * i.quantity,
        })),
      },
    });
  } catch (err: any) {
    console.error('[OrderLookup] Error:', err);
    return NextResponse.json(
      { error: 'Failed to look up consignment.' },
      { status: 500 }
    );
  }
}
