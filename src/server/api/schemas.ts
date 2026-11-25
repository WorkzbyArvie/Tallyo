import { z } from "zod";

/** Request validation for /api/pos/*. Money/quantities stay decimal STRINGS end to end. */
const uuid = z.string().uuid();
const money = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter an amount like 150 or 150.50");
const qty = z.string().regex(/^\d{1,9}(\.\d{1,3})?$/, "Invalid quantity");
const fraction = z.string().regex(/^(0(\.\d{1,4})?|1(\.0{1,4})?)$/, "Percent must be between 0 and 1");
const pin = z.string().regex(/^\d{4,6}$/, "PIN is 4–6 digits");

export const overrideSchema = z.object({ managerStaffId: uuid, pin }).nullable().optional();

const discountSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("PERCENT"), value: fraction }),
  z.object({ kind: z.literal("AMOUNT"), value: money }),
]);

export const cartSchema = z.object({
  orderType: z.enum(["DINE_IN", "TAKEOUT", "DELIVERY", "RETAIL", "SERVICE"]),
  tableId: uuid.nullable().optional(),
  customerId: uuid.nullable().optional(),
  guestCount: z.number().int().min(1).max(500).optional(),
  scPwd: z
    .object({
      beneficiaries: z
        .array(z.object({ type: z.enum(["SENIOR_CITIZEN", "PWD"]), name: z.string().trim().min(1).max(120), idNo: z.string().trim().min(1).max(60), tin: z.string().trim().max(20).nullable().optional() }))
        .max(50),
    })
    .nullable()
    .optional(),
  orderDiscount: z
    .union([z.object({ kind: z.literal("PERCENT"), value: fraction, reason: z.string().trim().min(1).max(200) }), z.object({ kind: z.literal("AMOUNT"), value: money, reason: z.string().trim().min(1).max(200) })])
    .nullable()
    .optional(),
  lines: z
    .array(
      z.object({
        productId: uuid,
        quantity: qty,
        modifierIds: z.array(uuid).max(30).optional(),
        priceOverride: z.object({ unitPrice: z.string().regex(/^\d{1,12}(\.\d{1,4})?$/), reason: z.string().trim().min(1).max(200) }).nullable().optional(),
        lineDiscount: discountSchema.nullable().optional(),
        serials: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
        note: z.string().max(200).nullable().optional(),
      }),
    )
    .min(1)
    .max(500),
  note: z.string().max(500).nullable().optional(),
});

export const createOrderSchema = z.object({ idempotencyKey: uuid, cart: cartSchema, park: z.boolean().optional(), override: overrideSchema, clientCreatedAt: z.string().datetime().nullable().optional() });
export const updateOrderSchema = z.object({ expectedVersion: z.number().int().min(0), cart: cartSchema, override: overrideSchema });

export const paymentSchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("CASH"), idempotencyKey: uuid, tendered: money, offline: z.boolean().optional() }),
  z.object({ method: z.literal("MANUAL_DIGITAL"), idempotencyKey: uuid, amount: money, channel: z.string().trim().min(2).max(40), referenceNumber: z.string().trim().min(3).max(80), offline: z.boolean().optional() }),
  z.object({ method: z.literal("GATEWAY"), idempotencyKey: uuid, amount: money, gatewayMethod: z.enum(["qrph", "gcash", "paymaya", "card"]) }),
]);

export const voidSchema = z.object({ reason: z.string().trim().min(3).max(300), override: overrideSchema });
export const refundSchema = z.object({
  idempotencyKey: uuid,
  lines: z.array(z.object({ orderLineId: uuid, quantity: qty })).min(1).max(500),
  reason: z.string().trim().min(3).max(300),
  restock: z.boolean(),
  override: overrideSchema,
});

export const loginSchema = z.object({ staffId: uuid, pin });
export const pairSchema = z.object({ deviceToken: z.string().trim().min(20).max(200) });

export const openShiftSchema = z.object({ idempotencyKey: uuid, openingFloat: money });
export const closeShiftSchema = z.object({ shiftId: uuid, countedCash: money, countedBreakdown: z.record(z.string(), z.number().int().min(0)).nullable().optional(), override: overrideSchema });
export const cashMovementSchema = z.object({
  idempotencyKey: uuid,
  type: z.enum(["CASH_IN", "CASH_OUT", "NO_SALE_OPEN"]),
  amount: money,
  reasonCode: z.string().max(40),
  note: z.string().max(200).nullable().optional(),
  override: overrideSchema,
});

export const attendanceSchema = z.object({
  action: z.enum(["CLOCK_IN", "CLOCK_OUT", "BREAK_START", "BREAK_END"]),
  staffId: uuid,
  pin,
  idempotencyKey: uuid,
  at: z.string().datetime().nullable().optional(),
  offline: z.boolean().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
});

export const parkSchema = z.object({ parked: z.boolean() });
