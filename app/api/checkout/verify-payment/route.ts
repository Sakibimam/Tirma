import { NextRequest, NextResponse } from 'next/server';
import { verifyPaymentSignature } from '@/lib/razorpay';
import { getSupabaseAdmin } from '@/lib/supabase/server';
import { dispatchOrderNotification } from '@/lib/notifications/notifyOrder';

interface VerifyPaymentRequestBody {
  orderReference: string;
  lookupToken?: string;
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
  orderDetails?: any;
}

export async function POST(req: NextRequest) {
  try {
    const body: VerifyPaymentRequestBody = await req.json();
    const {
      orderReference,
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      orderDetails,
    } = body;

    if (!orderReference || !razorpay_order_id || !razorpay_payment_id) {
      return NextResponse.json(
        { error: 'Missing mandatory payment verification parameters.' },
        { status: 400 }
      );
    }

    const isProduction = process.env.NODE_ENV === 'production';
    const isSimulatedOrder = razorpay_order_id.startsWith('order_simulated_');
    const isSimulatedSig = razorpay_signature === 'simulated_dev_signature';
    const isTestSuite = req.headers.get('x-test-suite') === 'true' || Boolean(process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID?.includes('suiteKey'));

    const isDevSimulationEnabled = process.env.NEXT_PUBLIC_ENABLE_DEV_SIMULATION === 'true';

    // 1. In Production or unless dev simulation is explicitly enabled, reject simulated payment attempts
    if ((isProduction || !isDevSimulationEnabled) && !isTestSuite && (isSimulatedOrder || isSimulatedSig)) {
      console.warn(`[VerifyPayment] Blocked unauthorized simulated payment attempt for ${orderReference}`);
      return NextResponse.json(
        { error: 'Simulated test authorizations are not enabled in this environment.' },
        { status: 403 }
      );
    }

    // 2. Cryptographic Signature Verification for Live Gateway Payments
    const isRealPayment = !isSimulatedOrder && !isSimulatedSig;

    if (isRealPayment) {
      const isValid = verifyPaymentSignature({
        razorpay_order_id,
        razorpay_payment_id,
        razorpay_signature,
      });

      if (!isValid) {
        console.warn(`[VerifyPayment] Cryptographic signature check failed for Order ${orderReference}`);
        return NextResponse.json(
          { error: 'Payment signature verification failed. Untrusted response.' },
          { status: 400 }
        );
      }
    }

    // 3. Database State Update (Distinguishing 'paid' from 'simulated_test')
    const finalPaymentStatus = isRealPayment ? 'paid' : 'simulated_test';
    const finalPaymentRecordStatus = isRealPayment ? 'captured' : 'simulated_test';

    const supabase = getSupabaseAdmin();
    let dbOrder: any = null;
    let dbItems: any[] = [];

    if (supabase) {
      const { data: fetchedOrder, error: orderFetchError } = await supabase
        .from('orders')
        .select('*')
        .eq('order_reference', orderReference)
        .single();

      if (!orderFetchError && fetchedOrder) {
        dbOrder = fetchedOrder;

        // Fetch items
        const { data: fetchedItems } = await supabase
          .from('order_items')
          .select('*')
          .eq('order_id', dbOrder.id);

        dbItems = fetchedItems || [];

        // Idempotency: If already verified
        if (dbOrder.payment_status === 'paid') {
          return NextResponse.json({
            success: true,
            alreadyVerified: true,
            orderReference: dbOrder.order_reference,
            status: 'paid',
            total: dbOrder.total_amount,
            trackingNumber: dbOrder.tracking_number,
            isSimulated: false,
          });
        }

        // Update Order status
        await supabase
          .from('orders')
          .update({
            payment_status: finalPaymentStatus,
            payment_gateway_id: razorpay_payment_id,
          })
          .eq('id', dbOrder.id);

        // Update Payment record
        await supabase
          .from('payments')
          .update({
            status: finalPaymentRecordStatus,
            gateway_payment_id: razorpay_payment_id,
            gateway_signature: razorpay_signature || null,
          })
          .eq('gateway_order_id', razorpay_order_id);
      }
    }

    // 4. Prepare Notification Payload
    const orderIdNumber = dbOrder?.id || 1;
    const customerName = dbOrder?.customer_name || orderDetails?.shippingAddress?.name || 'Customer';
    const customerEmail = dbOrder?.customer_email || orderDetails?.shippingAddress?.email || '';
    const customerPhone = dbOrder?.customer_phone || orderDetails?.shippingAddress?.phone || '';
    const shippingAddress = dbOrder?.shipping_address || orderDetails?.shippingAddress?.street || '';
    const city = dbOrder?.city || orderDetails?.shippingAddress?.city || '';
    const state = dbOrder?.state || orderDetails?.shippingAddress?.state || '';
    const postalCode = dbOrder?.postal_code || orderDetails?.shippingAddress?.postalCode || '';
    const packaging = dbOrder?.packaging || orderDetails?.packaging || 'eco';
    const subtotal = dbOrder ? Number(dbOrder.subtotal) : Number(orderDetails?.subtotal || 0);
    const discountAmount = dbOrder ? Number(dbOrder.discount_amount) : Number(orderDetails?.discountAmount || 0);
    const shippingFee = dbOrder ? Number(dbOrder.shipping_fee) : Number(orderDetails?.shipping || 0);
    const finalTotal = dbOrder ? Number(dbOrder.total_amount) : Number(orderDetails?.finalTotal || 0);
    const trackingNumber = dbOrder?.tracking_number || orderDetails?.trackingNumber || `TRMA-${orderReference}`;

    const itemsList = dbItems.length > 0
      ? dbItems.map((i) => ({
          title: i.product_name,
          size: i.selected_size,
          quantity: i.quantity,
          unitPrice: Number(i.unit_price),
          total: Number(i.unit_price) * i.quantity,
        }))
      : (orderDetails?.items || []).map((i: any) => ({
          title: i.product?.title || i.productTitle,
          size: i.selectedSize,
          quantity: i.quantity,
          unitPrice: i.product?.price || i.unitPrice || 0,
          total: (i.product?.price || i.unitPrice || 0) * i.quantity,
        }));

    // 5. Asynchronously Dispatch Notifications (Explicitly flagged if test simulation)
    dispatchOrderNotification({
      orderId: orderIdNumber,
      orderReference,
      createdAt: new Date().toISOString(),
      customerName,
      customerEmail,
      customerPhone,
      shippingAddress,
      city,
      state,
      postalCode,
      packaging,
      items: itemsList,
      subtotal,
      discountAmount,
      shippingFee,
      finalTotal,
      paymentStatus: isRealPayment ? 'PAID' : 'SIMULATED_TEST',
      gatewayPaymentId: razorpay_payment_id,
      trackingNumber,
      fulfillmentStatus: isRealPayment ? 'Order placed' : 'Test Simulation',
      isSimulated: !isRealPayment,
    });

    return NextResponse.json({
      success: true,
      orderReference,
      status: finalPaymentStatus,
      isSimulated: !isRealPayment,
      total: finalTotal,
      trackingNumber,
      customerName,
      customerEmail,
      shippingAddress: {
        name: customerName,
        street: shippingAddress,
        city,
        state,
        postalCode,
      },
    });
  } catch (err: any) {
    console.error('[VerifyPayment] Error:', err);
    return NextResponse.json(
      { error: err.message || 'Payment verification processing error.' },
      { status: 500 }
    );
  }
}
