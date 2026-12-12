BEGIN;

ALTER TABLE public.order_items
    DROP CONSTRAINT IF EXISTS order_items_order_id_fkey,
    ADD CONSTRAINT order_items_order_id_fkey
        FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;
ALTER TABLE public.payments
    DROP CONSTRAINT IF EXISTS payments_order_id_fkey,
    ADD CONSTRAINT payments_order_id_fkey
        FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;

ALTER TABLE public.orders
    ADD COLUMN checkout_session_hash text,
    ADD COLUMN checkout_request_key uuid,
    ADD COLUMN checkout_fingerprint text,
    ADD COLUMN checkout_mode text CHECK (checkout_mode IN ('test', 'live')),
    ADD COLUMN receipt_token_hash text,
    ADD COLUMN refunded_amount_paise bigint NOT NULL DEFAULT 0,
    ADD CONSTRAINT orders_checkout_request_unique UNIQUE (checkout_session_hash, checkout_request_key),
    ADD CONSTRAINT orders_secure_receipt_unique UNIQUE (receipt_token_hash);

CREATE UNIQUE INDEX payments_razorpay_order_unique
    ON public.payments(gateway_order_id) WHERE gateway = 'razorpay' AND gateway_order_id IS NOT NULL;
CREATE UNIQUE INDEX payments_razorpay_payment_unique
    ON public.payments(gateway_payment_id) WHERE gateway = 'razorpay' AND gateway_payment_id IS NOT NULL;

DROP POLICY IF EXISTS "Authenticated users can view their own orders" ON public.orders;
DROP POLICY IF EXISTS "Authenticated users can view their own order items" ON public.order_items;
REVOKE ALL ON public.orders, public.order_items, public.payments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.orders, public.order_items, public.payments TO service_role;

CREATE TABLE public.checkout_rate_limits (
    bucket text PRIMARY KEY,
    expires_at timestamptz NOT NULL,
    hits integer NOT NULL
);
CREATE INDEX checkout_rate_limits_expiry ON public.checkout_rate_limits(expires_at);

CREATE TABLE public.razorpay_events (
    event_id text PRIMARY KEY,
    gateway_order_id text NOT NULL,
    outcome text,
    received_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.order_notification_outbox (
    order_id bigint NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
    channel text NOT NULL CHECK (channel IN ('sheet', 'email')),
    attempts integer NOT NULL DEFAULT 0,
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    lease_id uuid,
    snapshot_delivered_at timestamptz,
    PRIMARY KEY (order_id, channel)
);
CREATE INDEX order_notification_outbox_due
    ON public.order_notification_outbox(next_attempt_at) WHERE snapshot_delivered_at IS NULL;

ALTER TABLE public.checkout_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.razorpay_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_notification_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.checkout_rate_limits, public.razorpay_events, public.order_notification_outbox
    FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON public.order_notification_outbox TO service_role;

CREATE FUNCTION public.checkout_take_rate_limit(p_bucket text, p_limit integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    count_after integer;
BEGIN
    DELETE FROM public.checkout_rate_limits WHERE expires_at <= now() AND bucket <> p_bucket;
    INSERT INTO public.checkout_rate_limits AS limits (bucket, expires_at, hits)
    VALUES (p_bucket, now() + interval '1 minute', 1)
    ON CONFLICT (bucket) DO UPDATE
        SET hits = CASE WHEN limits.expires_at <= now() THEN 1 ELSE least(limits.hits + 1, p_limit + 1) END,
            expires_at = CASE WHEN limits.expires_at <= now() THEN EXCLUDED.expires_at ELSE limits.expires_at END
    RETURNING hits INTO count_after;
    RETURN count_after <= p_limit;
END;
$$;

CREATE FUNCTION public.checkout_reserve_order(p_order jsonb, p_items jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    chosen public.orders;
    created boolean;
BEGIN
    INSERT INTO public.orders (
        order_reference, checkout_session_hash, checkout_request_key, checkout_fingerprint, checkout_mode,
        receipt_token_hash, customer_email, customer_name, customer_phone, shipping_address,
        city, state, postal_code, packaging, subtotal, discount_code, discount_amount, shipping_fee, total_amount
    ) VALUES (
        p_order->>'order_reference', p_order->>'checkout_session_hash', (p_order->>'checkout_request_key')::uuid,
        p_order->>'checkout_fingerprint', p_order->>'checkout_mode', p_order->>'receipt_token_hash', p_order->>'customer_email',
        p_order->>'customer_name', p_order->>'customer_phone', p_order->>'shipping_address', p_order->>'city',
        p_order->>'state', p_order->>'postal_code', p_order->>'packaging', (p_order->>'subtotal')::numeric,
        p_order->>'discount_code', (p_order->>'discount_amount')::numeric, (p_order->>'shipping_fee')::numeric,
        (p_order->>'total_amount')::numeric
    ) ON CONFLICT (checkout_session_hash, checkout_request_key) DO NOTHING
    RETURNING * INTO chosen;
    created := FOUND;
    IF created THEN
        INSERT INTO public.order_items (order_id, product_id, product_name, quantity, unit_price, selected_size)
        SELECT chosen.id, i.product_id, i.product_name, i.quantity, i.unit_price, i.selected_size
        FROM jsonb_to_recordset(p_items) AS i(product_id text, product_name text, quantity integer, unit_price numeric, selected_size text);
        IF NOT FOUND THEN RAISE EXCEPTION 'Order requires items'; END IF;
    ELSE
        SELECT * INTO STRICT chosen FROM public.orders
        WHERE checkout_session_hash = p_order->>'checkout_session_hash'
          AND checkout_request_key = (p_order->>'checkout_request_key')::uuid;
    END IF;
    RETURN jsonb_build_object('created', created, 'order', to_jsonb(chosen));
END;
$$;

CREATE FUNCTION public.checkout_attach_gateway(p_order_id bigint, p_gateway_order_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    target public.orders;
    existing text;
BEGIN
    SELECT * INTO STRICT target FROM public.orders
    WHERE id = p_order_id AND checkout_request_key IS NOT NULL FOR UPDATE;
    SELECT gateway_order_id INTO existing FROM public.payments WHERE order_id = target.id AND gateway = 'razorpay';
    IF FOUND THEN
        IF existing IS DISTINCT FROM p_gateway_order_id THEN RAISE EXCEPTION 'Different provider order already attached'; END IF;
        RETURN;
    END IF;
    INSERT INTO public.payments (order_id, gateway, gateway_order_id, amount, currency)
    VALUES (target.id, 'razorpay', p_gateway_order_id, target.total_amount, 'INR');
END;
$$;

CREATE FUNCTION public.checkout_apply_payment(
    p_event_id text, p_kind text, p_gateway_order_id text, p_gateway_payment_id text,
    p_amount bigint, p_currency text, p_refunded bigint, p_mode text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    target public.orders;
    payment public.payments;
    expected bigint;
BEGIN
    IF p_event_id IS NOT NULL THEN
        INSERT INTO public.razorpay_events (event_id, gateway_order_id) VALUES (p_event_id, p_gateway_order_id)
        ON CONFLICT DO NOTHING;
        IF NOT FOUND THEN RETURN 'duplicate'; END IF;
    END IF;

    SELECT o.* INTO target FROM public.orders o JOIN public.payments p ON p.order_id = o.id
    WHERE p.gateway = 'razorpay' AND p.gateway_order_id = p_gateway_order_id
      AND o.checkout_request_key IS NOT NULL AND o.checkout_mode = p_mode FOR UPDATE OF o;
    IF NOT FOUND THEN RAISE EXCEPTION 'Checkout order not reconciled yet'; END IF;
    SELECT * INTO STRICT payment FROM public.payments
    WHERE gateway = 'razorpay' AND gateway_order_id = p_gateway_order_id;

    IF p_kind = 'failed' THEN
        UPDATE public.payments SET error_message = 'Provider reported a failed attempt'
        WHERE id = payment.id AND status = 'pending';
        UPDATE public.razorpay_events SET outcome = 'failed_attempt' WHERE event_id = p_event_id;
        RETURN target.payment_status;
    END IF;
    expected := (target.total_amount * 100)::bigint;
    IF p_kind NOT IN ('captured', 'refund') OR p_currency IS DISTINCT FROM 'INR'
        OR p_amount IS DISTINCT FROM expected OR p_gateway_payment_id IS NULL
        OR p_refunded IS NULL OR p_refunded < 0 OR p_refunded > expected
        OR (payment.gateway_payment_id IS NOT NULL AND payment.gateway_payment_id <> p_gateway_payment_id) THEN
        UPDATE public.razorpay_events SET outcome = 'mismatch' WHERE event_id = p_event_id;
        RETURN 'mismatch';
    END IF;
    IF target.payment_status = 'refunded' THEN
        UPDATE public.razorpay_events SET outcome = 'refunded' WHERE event_id = p_event_id;
        RETURN 'refunded';
    END IF;
    p_refunded := greatest(p_refunded, target.refunded_amount_paise);

    UPDATE public.payments
    SET gateway_payment_id = p_gateway_payment_id, status = CASE WHEN p_refunded = expected THEN 'refunded' ELSE 'captured' END,
        error_message = NULL
    WHERE id = payment.id;
    UPDATE public.orders
    SET payment_status = CASE WHEN p_refunded = expected THEN 'refunded' ELSE 'paid' END,
        payment_gateway_id = p_gateway_payment_id, refunded_amount_paise = p_refunded
    WHERE id = target.id;
    UPDATE public.razorpay_events SET outcome = CASE WHEN p_refunded = expected THEN 'refunded' ELSE 'paid' END
    WHERE event_id = p_event_id;
    IF p_refunded = expected THEN RETURN 'refunded'; END IF;
    IF target.payment_status <> 'paid' THEN
        INSERT INTO public.order_notification_outbox (order_id, channel)
        VALUES (target.id, 'sheet'), (target.id, 'email') ON CONFLICT DO NOTHING;
    END IF;
    RETURN 'paid';
END;
$$;

CREATE FUNCTION public.checkout_claim_notifications(p_lease_id uuid, p_mode text)
RETURNS SETOF public.order_notification_outbox LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
    WITH due AS (
        SELECT n.order_id, n.channel FROM public.order_notification_outbox n
        JOIN public.orders o ON o.id = n.order_id
        WHERE n.snapshot_delivered_at IS NULL AND n.next_attempt_at <= now()
          AND o.payment_status = 'paid' AND o.checkout_mode = p_mode
        ORDER BY n.next_attempt_at, n.order_id, n.channel
        LIMIT 8 FOR UPDATE OF n SKIP LOCKED
    )
    UPDATE public.order_notification_outbox n
    SET lease_id = p_lease_id, attempts = n.attempts + 1,
        next_attempt_at = now() + interval '1 minute' * least(1440, power(2, least(n.attempts, 11)))
    FROM due WHERE n.order_id = due.order_id AND n.channel = due.channel RETURNING n.*;
$$;

REVOKE ALL ON FUNCTION public.checkout_take_rate_limit(text, integer),
    public.checkout_reserve_order(jsonb, jsonb), public.checkout_attach_gateway(bigint, text),
    public.checkout_apply_payment(text, text, text, text, bigint, text, bigint, text),
    public.checkout_claim_notifications(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.checkout_take_rate_limit(text, integer),
    public.checkout_reserve_order(jsonb, jsonb), public.checkout_attach_gateway(bigint, text),
    public.checkout_apply_payment(text, text, text, text, bigint, text, bigint, text),
    public.checkout_claim_notifications(uuid, text) TO service_role;

COMMIT;
