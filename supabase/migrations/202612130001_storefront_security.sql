BEGIN;

DO $$
BEGIN
  IF to_regclass('public."Orders"') IS NOT NULL THEN
    REVOKE ALL ON TABLE public."Orders" FROM PUBLIC, anon, authenticated;
  END IF;
  IF to_regclass('public."Payments"') IS NOT NULL THEN
    REVOKE ALL ON TABLE public."Payments" FROM PUBLIC, anon, authenticated;
  END IF;
END;
$$;

COMMIT;
