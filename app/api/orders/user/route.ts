import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase/server';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = (body.email || '').trim().toLowerCase();
    const userId = (body.userId || '').trim();

    if (!email && !userId) {
      return NextResponse.json({ error: 'Identification required' }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return NextResponse.json({ orders: [] });
    }

    let query = supabase.from('orders').select('*').order('created_at', { ascending: false });

    if (userId) {
      query = query.eq('user_id', userId);
    } else {
      query = query.ilike('customer_email', email);
    }

    const { data: orders, error } = await query;
    if (error || !orders) {
      return NextResponse.json({ orders: [] });
    }

    const orderIds = orders.map((o) => o.id);
    const { data: allItems } = await supabase
      .from('order_items')
      .select('*')
      .in('order_id', orderIds);

    const formattedOrders = orders.map((o) => {
      const items = (allItems || []).filter((item) => item.order_id === o.id);
      return {
        id: String(o.id),
        orderNumber: o.order_reference,
        date: new Date(o.created_at).toLocaleDateString('en-IN', {
          month: 'long',
          day: 'numeric',
          year: 'numeric',
        }),
        status: o.fulfillment_status === 'pending'
          ? (o.payment_status === 'paid' ? 'Order placed' : 'Pending payment')
          : o.fulfillment_status,
        paymentStatus: o.payment_status,
        total: Number(o.total_amount),
        trackingNumber: o.tracking_number || `TRMA-${o.order_reference}-IND`,
        shippingAddress: {
          name: o.customer_name,
          street: o.shipping_address,
          city: o.city,
          state: o.state,
          postalCode: o.postal_code,
          country: 'India',
        },
        items: items.map((i) => ({
          productTitle: i.product_name,
          selectedSize: i.selected_size,
          quantity: i.quantity,
          unitPrice: Number(i.unit_price),
        })),
      };
    });

    return NextResponse.json({ success: true, orders: formattedOrders });
  } catch (err: any) {
    console.error('[UserOrders] Error:', err);
    return NextResponse.json({ error: 'Failed to fetch user consignments' }, { status: 500 });
  }
}
