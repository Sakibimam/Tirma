BEGIN;

DO $$
DECLARE
    draft jsonb := '{
      "order_reference":"TRM-ces-local-test", "checkout_session_hash":"checkout-session-fixture",
      "checkout_request_key":"5d40eec2-c64f-4818-84e6-37eb37df6886", "checkout_fingerprint":"fingerprint",
      "receipt_token_hash":"receipt-fixture", "checkout_mode":"live", "customer_name":"Test Customer",
      "customer_email":"customer@example.test", "shipping_address":"No real address",
      "city":"Delhi", "state":"Delhi", "postal_code":"110001", "packaging":"eco", "subtotal":500,
      "discount_amount":0, "shipping_fee":120, "total_amount":620
    }';
    items jsonb := '[{"product_id":"tea","product_name":"Tea","selected_size":"100 g","quantity":1,"unit_price":500}]';
    first jsonb;
    retry jsonb;
    checkout_id bigint;
    current_state text;
    lease uuid := '20a4b409-163f-49c2-98ca-74152b0e126a';
    notification_count integer;
BEGIN
    IF has_table_privilege('anon', 'public.orders', 'SELECT')
        OR has_table_privilege('authenticated', 'public.orders', 'SELECT')
        OR has_function_privilege('anon', 'public.checkout_reserve_order(jsonb,jsonb)', 'EXECUTE')
        OR NOT has_function_privilege('service_role', 'public.checkout_reserve_order(jsonb,jsonb)', 'EXECUTE')
        OR NOT has_table_privilege('service_role', 'public.orders', 'SELECT') THEN
        RAISE EXCEPTION 'Unexpected checkout permissions';
    END IF;

    BEGIN
        PERFORM public.checkout_reserve_order(draft, '[]');
        RAISE ASSERT_FAILURE USING MESSAGE = 'Accepted order without items';
    EXCEPTION WHEN raise_exception THEN
        IF EXISTS (SELECT FROM public.orders WHERE order_reference = draft->>'order_reference') THEN
            RAISE ASSERT_FAILURE USING MESSAGE = 'A failed transaction left an order';
        END IF;
    END;

    first := public.checkout_reserve_order(draft, items);
    retry := public.checkout_reserve_order(draft || '{"checkout_fingerprint":"different"}', items);
    checkout_id := (first->'order'->>'id')::bigint;
    ASSERT (first->>'created')::boolean AND NOT (retry->>'created')::boolean;
    ASSERT (retry->'order'->>'id')::bigint = checkout_id;
    ASSERT retry->'order'->>'checkout_fingerprint' = 'fingerprint';
    ASSERT (SELECT count(*) FROM public.order_items WHERE order_id = checkout_id) = 1;
    ASSERT (SELECT tracking_number FROM public.orders WHERE id = checkout_id) IS NULL;

    BEGIN
        PERFORM public.checkout_apply_payment('evt_Retry', 'captured', 'order_Example', 'pay_Example', 62000, 'INR', 0, 'live');
        RAISE ASSERT_FAILURE USING MESSAGE = 'Acknowledged event without a mapped order';
    EXCEPTION WHEN raise_exception THEN
        ASSERT NOT EXISTS (SELECT FROM public.razorpay_events WHERE event_id = 'evt_Retry');
    END;
    PERFORM public.checkout_attach_gateway(checkout_id, 'order_Example');
    PERFORM public.checkout_attach_gateway(checkout_id, 'order_Example');

    current_state := public.checkout_apply_payment('evt_Amount', 'captured', 'order_Example', 'pay_Example', 100, 'INR', 0, 'live');
    ASSERT current_state = 'mismatch';
    current_state := public.checkout_apply_payment('evt_Currency', 'captured', 'order_Example', 'pay_Example', 62000, 'USD', 0, 'live');
    ASSERT current_state = 'mismatch';
    ASSERT (SELECT payment_status FROM public.orders WHERE id = checkout_id) = 'pending';

    current_state := public.checkout_apply_payment('evt_Retry', 'captured', 'order_Example', 'pay_Example', 62000, 'INR', 0, 'live');
    ASSERT current_state = 'paid';
    current_state := public.checkout_apply_payment('evt_Retry', 'captured', 'order_Example', 'pay_Example', 62000, 'INR', 0, 'live');
    ASSERT current_state = 'duplicate';
    PERFORM public.checkout_apply_payment(NULL, 'captured', 'order_Example', 'pay_Example', 62000, 'INR', 0, 'live');
    PERFORM public.checkout_apply_payment('evt_LateFail', 'failed', 'order_Example', 'pay_FailedTry', NULL, NULL, 0, 'live');
    ASSERT (SELECT status FROM public.payments WHERE order_id = checkout_id) = 'captured';
    ASSERT (SELECT count(*) FROM public.order_notification_outbox WHERE order_id = checkout_id) = 2;
    SELECT count(*) INTO notification_count FROM public.checkout_claim_notifications(lease, 'test') WHERE order_id = checkout_id;
    ASSERT notification_count = 0;
    SELECT count(*) INTO notification_count FROM public.checkout_claim_notifications(lease, 'live') WHERE order_id = checkout_id;
    ASSERT notification_count = 2;
    SELECT count(*) INTO notification_count FROM public.checkout_claim_notifications(lease, 'live') WHERE order_id = checkout_id;
    ASSERT notification_count = 0;

    current_state := public.checkout_apply_payment('evt_PartialRefund', 'refund', 'order_Example', 'pay_Example', 62000, 'INR', 1000, 'live');
    ASSERT current_state = 'paid';
    PERFORM public.checkout_apply_payment('evt_StaleCapture', 'captured', 'order_Example', 'pay_Example', 62000, 'INR', 0, 'live');
    ASSERT (SELECT refunded_amount_paise FROM public.orders WHERE id = checkout_id) = 1000;
    current_state := public.checkout_apply_payment('evt_FullRefund', 'refund', 'order_Example', 'pay_Example', 62000, 'INR', 62000, 'live');
    ASSERT current_state = 'refunded';
    PERFORM public.checkout_apply_payment('evt_LateCapture', 'captured', 'order_Example', 'pay_Example', 62000, 'INR', 0, 'live');
    ASSERT (SELECT payment_status FROM public.orders WHERE id = checkout_id) = 'refunded';

    ASSERT public.checkout_take_rate_limit('test-bucket', 2);
    ASSERT public.checkout_take_rate_limit('test-bucket', 2);
    ASSERT NOT public.checkout_take_rate_limit('test-bucket', 2);
END;
$$;

ROLLBACK;
