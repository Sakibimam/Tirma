-- ============================================================================
-- TIRMA TEA - ALIGN TABLE CASING & FOREIGN KEY CONSTRAINTS
-- Fixes the foreign key constraint on order_items to point to lowercase orders
-- and cleans up empty duplicate tables created with initial capitalized names.
-- ============================================================================

-- 1. Re-link order_items foreign key to canonical public.orders(id)
ALTER TABLE IF EXISTS public.order_items 
    DROP CONSTRAINT IF EXISTS order_items_order_id_fkey;

ALTER TABLE IF EXISTS public.order_items 
    ADD CONSTRAINT order_items_order_id_fkey 
    FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;

-- 2. Re-link payments foreign key to canonical public.orders(id)
ALTER TABLE IF EXISTS public.payments 
    DROP CONSTRAINT IF EXISTS payments_order_id_fkey;

ALTER TABLE IF EXISTS public.payments 
    ADD CONSTRAINT payments_order_id_fkey 
    FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;

-- 3. Safely drop empty duplicate capitalized tables if they exist
DROP TABLE IF EXISTS public."Orders" CASCADE;
DROP TABLE IF EXISTS public."Payments" CASCADE;
