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

DO $$
DECLARE
    cart jsonb;
    quote jsonb;
    sku_id text;
    price integer;
    owner_id uuid := '21a4b409-163f-49c2-98ca-74152b0e126a';
    draft jsonb := '{
      "order_reference":"TRM-catalog-test", "checkout_session_hash":"catalog-session-fixture",
      "checkout_request_key":"5d40eec2-c64f-4818-84e6-37eb37df6887", "checkout_fingerprint":"catalog-fingerprint",
      "receipt_token_hash":"catalog-receipt-fixture", "checkout_mode":"live", "customer_name":"Test Customer",
      "customer_email":"customer@example.test", "shipping_address":"No real address",
      "city":"Delhi", "state":"Delhi", "postal_code":"110001", "packaging":"eco"
    }';
    checkout_id bigint;
BEGIN
    ASSERT NOT has_function_privilege('anon', 'public.store_quote(jsonb,text)', 'EXECUTE');
    ASSERT NOT has_table_privilege('authenticated', 'public.catalog_variants', 'SELECT');
    SELECT sku, price_paise, jsonb_build_array(jsonb_build_object('productId', product_id, 'selectedSize', label, 'quantity', 1))
      INTO STRICT sku_id, price, cart FROM public.catalog_variants
      WHERE product_id = 'tirma-darjeeling-delight' ORDER BY sort_order LIMIT 1;
    UPDATE public.catalog_variants SET stock_qty = 1 WHERE sku = sku_id;
    INSERT INTO public.promotions (code, amount_paise, max_uses) VALUES ('SQLTEST', 1000, 1);
    quote := public.store_quote(cart, ' sqltest ');
    ASSERT (quote->>'subtotal')::numeric = price / 100.0;
    ASSERT (quote->>'discountAmount')::numeric = 10;
    ASSERT (quote->>'shippingFee')::numeric = 120;
    ASSERT (quote->>'finalTotal')::numeric = price / 100.0 - 10 + 120;
    draft := draft || jsonb_build_object('verified_user_id', owner_id, 'discount_code', quote->>'discountCode',
      'subtotal', quote->'subtotal', 'discount_amount', quote->'discountAmount',
      'shipping_fee', quote->'shippingFee', 'total_amount', quote->'finalTotal');
    checkout_id := (public.checkout_reserve_catalog_order(draft, cart)->'order'->>'id')::bigint;
    ASSERT (SELECT user_id FROM public.orders WHERE id = checkout_id) = owner_id;
    ASSERT (SELECT variant_sku FROM public.order_items WHERE order_id = checkout_id) = sku_id;
    ASSERT NOT (public.checkout_reserve_catalog_order(draft, cart)->>'created')::boolean;
    ASSERT (SELECT reserved_qty = 1 AND stock_qty = 1 FROM public.catalog_variants WHERE sku = sku_id);
    ASSERT (SELECT reserved_uses = 1 AND used_count = 0 FROM public.promotions WHERE code = 'SQLTEST');
    BEGIN
      PERFORM public.store_quote(cart, 'SQLTEST');
      RAISE ASSERT_FAILURE USING MESSAGE = 'Accepted out-of-stock bag';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    UPDATE public.orders SET inventory_expires_at = now() WHERE id = checkout_id;
    PERFORM public.checkout_expire_reservations();
    ASSERT (SELECT payment_status FROM public.orders WHERE id = checkout_id) = 'expired';
    ASSERT (SELECT reserved_qty = 0 AND stock_qty = 1 FROM public.catalog_variants WHERE sku = sku_id);
    ASSERT (SELECT reserved_uses = 0 AND used_count = 0 FROM public.promotions WHERE code = 'SQLTEST');

    draft := draft || '{"order_reference":"TRM-catalog-capture","receipt_token_hash":"catalog-capture-fixture",
      "checkout_request_key":"5d40eec2-c64f-4818-84e6-37eb37df6888"}';
    checkout_id := (public.checkout_reserve_catalog_order(draft, cart)->'order'->>'id')::bigint;
    PERFORM public.checkout_attach_gateway(checkout_id, 'order_Catalog');
    PERFORM public.checkout_apply_payment('evt_CatalogFailed', 'failed', 'order_Catalog', 'pay_Failed', NULL, NULL, 0, 'live');
    ASSERT (SELECT payment_status FROM public.orders WHERE id = checkout_id) = 'failed';
    ASSERT (SELECT reserved_qty = 0 AND stock_qty = 1 FROM public.catalog_variants WHERE sku = sku_id);
    ASSERT (SELECT reserved_uses = 0 AND used_count = 0 FROM public.promotions WHERE code = 'SQLTEST');
    ASSERT public.checkout_apply_payment('evt_Catalog', 'captured', 'order_Catalog', 'pay_Catalog',
      ((quote->>'finalTotal')::numeric * 100)::integer, 'INR', 0, 'live') = 'paid';
    ASSERT (SELECT reserved_qty = 0 AND stock_qty = 0 FROM public.catalog_variants WHERE sku = sku_id);
    ASSERT (SELECT reserved_uses = 0 AND used_count = 1 FROM public.promotions WHERE code = 'SQLTEST');
    ASSERT EXISTS (SELECT FROM public.order_notification_outbox WHERE order_id = checkout_id AND channel = 'customer_email');
    UPDATE public.catalog_variants SET stock_qty = 1 WHERE sku = sku_id;
    ASSERT public.store_quote(cart, 'SQLTEST')->>'discountCode' IS NULL;
END;
$$;

ROLLBACK;
