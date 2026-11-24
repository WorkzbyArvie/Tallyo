-- =============================================================================
-- Integrated POS — Row Level Security + integrity triggers (Supabase)
-- Apply AFTER `prisma migrate deploy` (idempotent; safe to re-run):
--   psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/sql/rls.sql
--
-- Trust model:
--   * The Next.js server talks to Postgres via Prisma as the table owner
--     (`postgres` role), which BYPASSES RLS. Tenant scoping there is enforced in
--     the service layer (every query filters by tenantId from the verified session).
--   * RLS is the SECOND line of defence for anything that reaches PostgREST /
--     supabase-js with the `anon` or `authenticated` role.
--       - anon:          no access to any table.
--       - authenticated: READ-ONLY rows of tenants where auth.uid() is linked
--                        to an ACTIVE Staff row. No client writes at all.
--       - Secret / internal tables: no policy => denied.
--   * Triggers below protect ledgers & snapshots even from the server role.
-- =============================================================================

-- ---------- helper: tenants the current Supabase user belongs to ------------
CREATE OR REPLACE FUNCTION public.current_tenant_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT s."tenantId"
  FROM public."Staff" s
  WHERE s."authUserId" = auth.uid()
    AND s."status" = 'ACTIVE'
$$;
REVOKE ALL ON FUNCTION public.current_tenant_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_tenant_ids() TO authenticated;

-- ---------- enable RLS on every table; read policy on tenant-scoped ones -----
DO $$
DECLARE
  t text;
  -- Tables with a "tenantId" column that authenticated owners/managers may READ.
  readable text[] := ARRAY[
    'Subscription','TenantModuleAddOn','TenantModuleConfig','TenantSettings',
    'Branch','Terminal','Role','Staff','Category','UnitOfMeasure','Product',
    'ModifierGroup','StockLevel','StockLedgerEntry','StockTransfer','SerialNumber',
    'Customer','DiningTable','KitchenTicket','Appointment','Order','OrderPayment',
    'Refund','Shift','CashMovement','ShiftReading','StaffSchedule',
    'staff_attendance','StaffActivityLog'
  ];
  -- Everything else is deny-all for client roles (server-only access):
  -- GatewayCredential (secrets), PaymentWebhookEvent, IdempotencyRecord, and
  -- child tables without tenantId (lines, modifiers, joins) read via the server.
  all_tables text[] := readable || ARRAY[
    'Tenant','GatewayCredential','PaymentWebhookEvent','IdempotencyRecord',
    'StaffBranch','UomConversion','RecipeComponent','Modifier','ProductModifierGroup',
    'StockTransferLine','OrderLineItem','OrderLineModifier','OrderDiscount',
    'RefundLine','RefundTender'
  ];
BEGIN
  FOREACH t IN ARRAY all_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM authenticated', t);
  END LOOP;

  FOREACH t IN ARRAY readable LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_read ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY tenant_read ON public.%I FOR SELECT TO authenticated
         USING ("tenantId" IN (SELECT public.current_tenant_ids()))', t);
  END LOOP;

  -- Tenant row itself is keyed by id.
  DROP POLICY IF EXISTS tenant_read ON public."Tenant";
  CREATE POLICY tenant_read ON public."Tenant" FOR SELECT TO authenticated
    USING (id IN (SELECT public.current_tenant_ids()));
END $$;

-- Secret/internal tables: no privilege at all for client roles (belt AND braces with RLS).
REVOKE ALL ON public."GatewayCredential", public."PaymentWebhookEvent", public."IdempotencyRecord"
  FROM authenticated, anon;

-- Staff.pinHash must never be readable by clients even within their tenant.
REVOKE SELECT ON public."Staff" FROM authenticated;
GRANT SELECT ("id","tenantId","roleId","authUserId","employeeCode","displayName","email",
              "status","createdAt","updatedAt") ON public."Staff" TO authenticated;

-- NOTE on FORCE RLS: the `postgres` role used by Prisma has BYPASSRLS on Supabase,
-- so FORCE only affects non-bypass roles. Verify with:
--   SELECT rolname, rolbypassrls FROM pg_roles WHERE rolname = current_user;

-- =============================================================================
-- APPEND-ONLY LEDGERS (block UPDATE/DELETE for every role, incl. server)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.forbid_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% blocked)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'integrity_constraint_violation';
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['StockLedgerEntry','StaffActivityLog','ShiftReading','CashMovement'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS append_only ON public.%I', t);
    EXECUTE format(
      'CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION public.forbid_mutation()', t);
  END LOOP;
END $$;
-- Tenant offboarding (hard delete) must go through a deliberate maintenance script
-- that disables these triggers inside a transaction.

-- =============================================================================
-- IMMUTABLE SALE SNAPSHOTS
-- Lines/modifiers/discounts may change only while the order is OPEN or PARKED.
-- Exception: OrderLineItem."quantityRefunded" may increase (refund bookkeeping).
-- =============================================================================
CREATE OR REPLACE FUNCTION public.guard_order_snapshot()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_order_id uuid;
  v_status   text;
BEGIN
  IF TG_TABLE_NAME = 'OrderLineModifier' THEN
    SELECT l."orderId" INTO v_order_id FROM public."OrderLineItem" l
     WHERE l.id = COALESCE(OLD."lineId", NEW."lineId");
  ELSE
    v_order_id := COALESCE(OLD."orderId", NEW."orderId");
  END IF;

  SELECT o."status"::text INTO v_status FROM public."Order" o WHERE o.id = v_order_id;
  IF v_status IS NULL OR v_status IN ('OPEN','PARKED') THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_TABLE_NAME = 'OrderLineItem' AND TG_OP = 'UPDATE'
     AND NEW."quantityRefunded" >= OLD."quantityRefunded"
     AND NEW."quantityRefunded" <= OLD."quantity"
     AND (to_jsonb(NEW) - 'quantityRefunded') = (to_jsonb(OLD) - 'quantityRefunded') THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION '% of order % is immutable in status %', TG_TABLE_NAME, v_order_id, v_status
    USING ERRCODE = 'integrity_constraint_violation';
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['OrderLineItem','OrderLineModifier','OrderDiscount'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS snapshot_guard ON public.%I', t);
    EXECUTE format(
      'CREATE TRIGGER snapshot_guard BEFORE INSERT OR UPDATE OR DELETE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION public.guard_order_snapshot()', t);
  END LOOP;
END $$;

-- Completed order money columns are frozen; only status/refund/void bookkeeping moves.
CREATE OR REPLACE FUNCTION public.guard_order_totals()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'OPEN' THEN
      RAISE EXCEPTION 'Only OPEN orders may be deleted (order %)', OLD.id
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."status" IN ('COMPLETED','PARTIALLY_REFUNDED','REFUNDED','VOIDED') AND (
       NEW."grossAmount"        IS DISTINCT FROM OLD."grossAmount"
    OR NEW."discountTotal"      IS DISTINCT FROM OLD."discountTotal"
    OR NEW."scPwdDiscountTotal" IS DISTINCT FROM OLD."scPwdDiscountTotal"
    OR NEW."vatExemptionTotal"  IS DISTINCT FROM OLD."vatExemptionTotal"
    OR NEW."vatableSales"       IS DISTINCT FROM OLD."vatableSales"
    OR NEW."vatAmount"          IS DISTINCT FROM OLD."vatAmount"
    OR NEW."vatExemptSales"     IS DISTINCT FROM OLD."vatExemptSales"
    OR NEW."zeroRatedSales"     IS DISTINCT FROM OLD."zeroRatedSales"
    OR NEW."totalAmount"        IS DISTINCT FROM OLD."totalAmount"
    OR NEW."receiptNumber"      IS DISTINCT FROM OLD."receiptNumber"
    OR NEW."vatRate"            IS DISTINCT FROM OLD."vatRate"
    OR NEW."priceMode"          IS DISTINCT FROM OLD."priceMode"
  ) THEN
    RAISE EXCEPTION 'Order % totals are immutable after completion', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS totals_guard ON public."Order";
CREATE TRIGGER totals_guard BEFORE UPDATE OR DELETE ON public."Order"
  FOR EACH ROW EXECUTE FUNCTION public.guard_order_totals();

-- =============================================================================
-- BIR ACCUMULATORS: sequences and grand total never go backwards
-- =============================================================================
CREATE OR REPLACE FUNCTION public.guard_terminal_counters()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."grandTotalAccumulated" < OLD."grandTotalAccumulated"
     OR NEW."lastReceiptNumber"  < OLD."lastReceiptNumber"
     OR NEW."lastVoidNumber"     < OLD."lastVoidNumber"
     OR NEW."lastRefundNumber"   < OLD."lastRefundNumber"
     OR NEW."lastZCounter"       < OLD."lastZCounter" THEN
    RAISE EXCEPTION 'Terminal % counters are non-resettable', OLD.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS counters_guard ON public."Terminal";
CREATE TRIGGER counters_guard BEFORE UPDATE ON public."Terminal"
  FOR EACH ROW EXECUTE FUNCTION public.guard_terminal_counters();

-- =============================================================================
-- CHECK constraints Prisma cannot express
-- =============================================================================
DO $$
BEGIN
  ALTER TABLE public."OrderPayment" DROP CONSTRAINT IF EXISTS payment_amounts_chk;
  ALTER TABLE public."OrderPayment" ADD CONSTRAINT payment_amounts_chk CHECK (
    "amountApplied" > 0
    AND "amountTendered" >= "amountApplied"
    AND "changeGiven" = "amountTendered" - "amountApplied"
    AND "amountRefunded" >= 0 AND "amountRefunded" <= "amountApplied"
    AND ("method" = 'CASH' OR "changeGiven" = 0)
  );

  ALTER TABLE public."Order" DROP CONSTRAINT IF EXISTS order_amounts_chk;
  ALTER TABLE public."Order" ADD CONSTRAINT order_amounts_chk CHECK (
    "totalAmount" >= 0 AND "amountPaid" >= 0
    AND "amountRefunded" >= 0 AND "amountRefunded" <= "amountPaid"
    AND "scPwdCount" >= 0 AND "scPwdCount" <= "guestCount" AND "guestCount" >= 1
    AND "totalAmount" = "vatableSales" + "vatAmount" + "vatExemptSales" + "zeroRatedSales"
  );

  ALTER TABLE public."OrderLineItem" DROP CONSTRAINT IF EXISTS line_amounts_chk;
  ALTER TABLE public."OrderLineItem" ADD CONSTRAINT line_amounts_chk CHECK (
    "quantity" > 0
    AND "quantityRefunded" >= 0 AND "quantityRefunded" <= "quantity"
    AND "lineTotal" = "vatableSales" + "vatAmount" + "vatExemptSales" + "zeroRatedSales"
  );

  ALTER TABLE public."Shift" DROP CONSTRAINT IF EXISTS shift_float_chk;
  ALTER TABLE public."Shift" ADD CONSTRAINT shift_float_chk CHECK ("openingFloat" >= 0);

  ALTER TABLE public."CashMovement" DROP CONSTRAINT IF EXISTS cash_movement_amount_chk;
  ALTER TABLE public."CashMovement" ADD CONSTRAINT cash_movement_amount_chk CHECK (
    ("type" = 'NO_SALE_OPEN' AND "amount" = 0) OR ("type" <> 'NO_SALE_OPEN' AND "amount" > 0)
  );
END $$;

-- Only one OPEN shift per terminal.
CREATE UNIQUE INDEX IF NOT EXISTS shift_one_open_per_terminal
  ON public."Shift" ("terminalId") WHERE "status" = 'OPEN';

-- Only one active attendance record (not clocked out) per staff.
CREATE UNIQUE INDEX IF NOT EXISTS attendance_one_open_per_staff
  ON public.staff_attendance ("staffId") WHERE "status" <> 'CLOCKED_OUT';
