BEGIN;

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS inventory_expires_at timestamptz;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS gateway_create_lease_until timestamptz;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS variant_sku text REFERENCES public.catalog_variants(sku);
ALTER TABLE public.catalog_variants ADD COLUMN IF NOT EXISTS reserved_qty integer NOT NULL DEFAULT 0
  CHECK (reserved_qty >= 0 AND reserved_qty <= stock_qty);
ALTER TABLE public.promotions ADD COLUMN IF NOT EXISTS reserved_uses integer NOT NULL DEFAULT 0 CHECK (reserved_uses >= 0);
CREATE INDEX IF NOT EXISTS catalog_inventory_expiry ON public.orders(inventory_expires_at) WHERE payment_status = 'pending';

CREATE OR REPLACE FUNCTION public.store_quote(p_items jsonb, p_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  line record;
  variant record;
  promo public.promotions;
  delivery public.store_shipping;
  item_list jsonb := '[]';
  subtotal bigint := 0;
  discount bigint := 0;
  shipping bigint;
  units integer := 0;
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Order bag is empty or invalid.';
  END IF;
  FOR line IN
    SELECT "productId" AS product_id, trim("selectedSize") AS size, sum(quantity) AS quantity,
      bool_and(coalesce(quantity BETWEEN 1 AND 50, false)) AS valid_quantity
    FROM jsonb_to_recordset(p_items) AS i("productId" text, "selectedSize" text, quantity integer)
    GROUP BY "productId", trim("selectedSize") ORDER BY "productId", trim("selectedSize")
  LOOP
    IF NOT line.valid_quantity OR line.quantity + units > 50 THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Order up to 50 packs at a time.';
    END IF;
    SELECT v.*, p.title INTO variant FROM public.catalog_variants v
    JOIN public.catalog_products p ON p.id = v.product_id
    WHERE v.product_id = line.product_id AND v.label = line.size
      AND v.active AND p.active AND NOT p.upcoming;
    IF NOT FOUND OR variant.stock_qty - variant.reserved_qty < line.quantity THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'A pack in your bag is no longer available in that quantity.';
    END IF;
    units := units + line.quantity;
    subtotal := subtotal + variant.price_paise::bigint * line.quantity;
    item_list := item_list || jsonb_build_object('sku', variant.sku, 'productId', variant.product_id,
      'productTitle', variant.title, 'selectedSize', variant.label, 'quantity', line.quantity,
      'unitPrice', variant.price_paise / 100.0, 'totalPrice', variant.price_paise * line.quantity / 100.0);
  END LOOP;

  SELECT * INTO promo FROM public.promotions WHERE code = upper(trim(p_code)) AND active
    AND (starts_at IS NULL OR starts_at <= now()) AND (ends_at IS NULL OR ends_at > now())
    AND subtotal >= min_subtotal_paise AND (max_uses IS NULL OR used_count + reserved_uses < max_uses);
  IF FOUND THEN
    discount := least(subtotal, coalesce(promo.amount_paise, round(subtotal * promo.percent / 10000.0) * 100));
  END IF;
  SELECT * INTO STRICT delivery FROM public.store_shipping WHERE id;
  shipping := CASE WHEN subtotal - discount >= delivery.free_threshold_paise OR subtotal = discount
    THEN 0 ELSE delivery.fee_paise END;
  RETURN jsonb_build_object('items', item_list, 'subtotal', subtotal / 100.0,
    'discountCode', promo.code, 'discountAmount', discount / 100.0, 'shippingFee', shipping / 100.0,
    'finalTotal', (subtotal - discount + shipping) / 100.0, 'freeShippingThreshold', delivery.free_threshold_paise / 100.0);
END;
$$;

CREATE OR REPLACE FUNCTION public.checkout_reserve_catalog_order(p_order jsonb, p_items jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  reserved jsonb;
  quote jsonb;
  item record;
  reserved_id bigint;
  expires_at timestamptz := now() + interval '30 minutes';
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended((p_order->>'checkout_session_hash') || ':' || (p_order->>'checkout_request_key'), 0));
  SELECT jsonb_build_object('created',false,'order',to_jsonb(o)) INTO reserved FROM public.orders o
    WHERE o.checkout_session_hash = p_order->>'checkout_session_hash'
      AND o.checkout_request_key = (p_order->>'checkout_request_key')::uuid;
  IF FOUND THEN RETURN reserved; END IF;

  quote := public.store_quote(p_items, p_order->>'discount_code');
  IF (quote->>'finalTotal')::numeric <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'This order requires a positive payment total.';
  END IF;
  IF (p_order->>'total_amount')::numeric IS DISTINCT FROM (quote->>'finalTotal')::numeric
    OR (p_order->>'subtotal')::numeric IS DISTINCT FROM (quote->>'subtotal')::numeric
    OR (p_order->>'discount_amount')::numeric IS DISTINCT FROM (quote->>'discountAmount')::numeric
    OR (p_order->>'shipping_fee')::numeric IS DISTINCT FROM (quote->>'shippingFee')::numeric
    OR p_order->>'discount_code' IS DISTINCT FROM quote->>'discountCode' THEN
    RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'The quote changed. Review your bag and try again.';
  END IF;

  IF quote->>'discountCode' IS NOT NULL THEN
    UPDATE public.promotions SET reserved_uses = reserved_uses + 1
    WHERE code = quote->>'discountCode' AND active
      AND (starts_at IS NULL OR starts_at <= now()) AND (ends_at IS NULL OR ends_at > now())
      AND (max_uses IS NULL OR reserved_uses + used_count < max_uses);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'The promotion is no longer available.'; END IF;
  END IF;
  FOR item IN SELECT * FROM jsonb_to_recordset(quote->'items') AS q(sku text, quantity integer, "unitPrice" numeric) ORDER BY sku LOOP
    UPDATE public.catalog_variants SET reserved_qty = reserved_qty + item.quantity
    WHERE sku = item.sku AND active AND stock_qty - reserved_qty >= item.quantity AND price_paise = item."unitPrice" * 100;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'Stock or prices changed. Review your bag and try again.'; END IF;
  END LOOP;
  SELECT public.checkout_reserve_order(p_order, jsonb_agg(jsonb_build_object('product_id', i->>'productId',
    'product_name', i->>'productTitle', 'quantity', i->'quantity', 'unit_price', i->'unitPrice', 'selected_size', i->>'selectedSize')))
    INTO reserved FROM jsonb_array_elements(quote->'items') i;
  reserved_id := (reserved->'order'->>'id')::bigint;
  UPDATE public.orders SET user_id = (p_order->>'verified_user_id')::uuid, inventory_expires_at = expires_at WHERE id = reserved_id;
  UPDATE public.order_items i SET variant_sku = v.sku FROM public.catalog_variants v
    WHERE i.order_id = reserved_id AND v.product_id = i.product_id AND v.label = i.selected_size;
  RETURN reserved || jsonb_build_object('order', (SELECT to_jsonb(o) FROM public.orders o WHERE o.id = reserved_id));
END;
$$;

CREATE OR REPLACE FUNCTION public.settle_catalog_inventory()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  item record;
  captured boolean := NEW.payment_status = 'paid' OR NEW.payment_status = 'refunded';
BEGIN
  IF OLD.inventory_expires_at IS NULL THEN RETURN NEW; END IF;
  IF OLD.payment_status IN ('expired', 'failed') AND captured THEN
    IF NEW.payment_status = 'refunded' THEN RETURN NEW; END IF;
    IF OLD.discount_code IS NOT NULL THEN
      UPDATE public.promotions SET used_count = used_count + 1 WHERE code = OLD.discount_code
        AND (max_uses IS NULL OR used_count + reserved_uses < max_uses);
      IF NOT FOUND THEN RAISE EXCEPTION 'Late capture requires promotion reconciliation'; END IF;
    END IF;
    FOR item IN SELECT variant_sku, quantity FROM public.order_items WHERE order_id = OLD.id ORDER BY variant_sku LOOP
      UPDATE public.catalog_variants SET stock_qty = stock_qty - item.quantity
        WHERE sku = item.variant_sku AND stock_qty - reserved_qty >= item.quantity;
      IF NOT FOUND THEN RAISE EXCEPTION 'Late capture requires inventory reconciliation'; END IF;
    END LOOP;
    RETURN NEW;
  END IF;
  IF OLD.payment_status <> 'pending' OR NOT (captured OR NEW.payment_status = 'expired' OR NEW.payment_status = 'failed')
    THEN RETURN NEW; END IF;
  IF OLD.discount_code IS NOT NULL THEN
    UPDATE public.promotions SET reserved_uses = reserved_uses - 1, used_count = used_count + captured::integer
    WHERE code = OLD.discount_code;
  END IF;
  FOR item IN SELECT variant_sku, quantity FROM public.order_items WHERE order_id = OLD.id ORDER BY variant_sku LOOP
    UPDATE public.catalog_variants SET reserved_qty = reserved_qty - item.quantity,
      stock_qty = stock_qty - CASE WHEN captured THEN item.quantity ELSE 0 END WHERE sku = item.variant_sku;
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS settle_catalog_inventory ON public.orders;
CREATE TRIGGER settle_catalog_inventory BEFORE UPDATE OF payment_status ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.settle_catalog_inventory();

CREATE OR REPLACE FUNCTION public.release_failed_catalog_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status = 'pending' AND NEW.error_message = 'Provider reported a failed attempt' THEN
    UPDATE public.orders SET payment_status = 'failed' WHERE id = NEW.order_id
      AND payment_status = 'pending' AND inventory_expires_at IS NOT NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.release_failed_catalog_payment() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS release_failed_catalog_payment ON public.payments;
CREATE TRIGGER release_failed_catalog_payment AFTER UPDATE OF error_message ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.release_failed_catalog_payment();

CREATE OR REPLACE FUNCTION public.checkout_expire_reservations()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH due AS (
    SELECT id FROM public.orders
    WHERE payment_status = 'pending' AND inventory_expires_at <= now()
      AND (gateway_create_lease_until IS NULL OR gateway_create_lease_until <= now())
    ORDER BY inventory_expires_at, id LIMIT 25 FOR UPDATE SKIP LOCKED
  )
  UPDATE public.orders o SET payment_status = 'expired' FROM due WHERE o.id = due.id;
$$;

CREATE OR REPLACE FUNCTION public.checkout_claim_gateway_creation(p_id bigint)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH claimed AS (
    UPDATE public.orders o SET gateway_create_lease_until = now() + interval '2 minutes'
    WHERE o.id = p_id AND o.payment_status = 'pending' AND o.inventory_expires_at > now() + interval '2 minutes'
      AND (o.gateway_create_lease_until IS NULL OR o.gateway_create_lease_until <= now())
      AND NOT EXISTS (SELECT 1 FROM public.payments p WHERE p.order_id = o.id AND p.gateway = 'razorpay')
    RETURNING 1
  ) SELECT EXISTS (SELECT 1 FROM claimed);
$$;

REVOKE ALL ON FUNCTION public.store_quote(jsonb,text), public.checkout_reserve_catalog_order(jsonb,jsonb),
  public.checkout_expire_reservations(), public.checkout_claim_gateway_creation(bigint), public.settle_catalog_inventory() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_quote(jsonb,text), public.checkout_reserve_catalog_order(jsonb,jsonb),
  public.checkout_expire_reservations(), public.checkout_claim_gateway_creation(bigint) TO service_role;

COMMIT;
