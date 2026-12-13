BEGIN;

CREATE TABLE IF NOT EXISTS public.newsletter_subscribers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE NOT NULL CHECK (email = lower(email)),
  subscribed_at timestamptz NOT NULL DEFAULT now(),
  unsubscribed_at timestamptz
);
ALTER TABLE public.newsletter_subscribers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.newsletter_subscribers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.newsletter_subscribers TO service_role;

ALTER TABLE public.order_notification_outbox DROP CONSTRAINT IF EXISTS order_notification_outbox_channel_check;
ALTER TABLE public.order_notification_outbox ADD CONSTRAINT order_notification_outbox_channel_check
  CHECK (channel IN ('sheet','email','customer_email'));

CREATE OR REPLACE FUNCTION public.queue_customer_receipt()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.payment_status = 'paid' AND OLD.payment_status <> 'paid' AND NEW.inventory_expires_at IS NOT NULL THEN
    INSERT INTO public.order_notification_outbox (order_id, channel)
      VALUES (NEW.id, 'customer_email') ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.queue_customer_receipt() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS queue_customer_receipt ON public.orders;
CREATE TRIGGER queue_customer_receipt AFTER UPDATE OF payment_status ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.queue_customer_receipt();

COMMIT;
