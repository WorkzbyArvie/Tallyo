import { z } from "zod";
import { MODULE_KEYS } from "@/domain/modules/catalog";

const uuid = z.string().uuid();
const name = z.string().trim().min(1).max(80);
const qty = z.string().regex(/^\d{1,10}(\.\d{1,3})?$/, "Enter a quantity (up to 3 decimals)");

export const adminLoginSchema = z.object({ email: z.string().trim().email("Enter a valid email").max(200), password: z.string().min(1, "Enter your password").max(200) });

export const pairTerminalSchema = z.object({
  branchId: uuid,
  name,
  code: z.string().trim().regex(/^[A-Za-z0-9-]{1,10}$/, "Code: up to 10 letters, numbers or dashes"),
});

export const moduleToggleSchema = z.object({ key: z.enum(MODULE_KEYS as unknown as [string, ...string[]]), enabled: z.boolean(), expectedVersion: z.number().int().min(0).optional() });

const pin = z.string().regex(/^\d{4,8}$/, "PIN must be 4 to 8 digits");

export const createStaffSchema = z.object({
  displayName: name,
  employeeCode: z.string().trim().min(1).max(20),
  roleId: uuid,
  pin,
  branchIds: z.array(uuid).min(1, "Assign at least one branch"),
  email: z.string().trim().email().max(200).nullable().optional(),
});

export const updateStaffSchema = z.object({
  displayName: name.optional(),
  roleId: uuid.optional(),
  status: z.enum(["ACTIVE", "SUSPENDED", "ARCHIVED"]).optional(),
  pin: pin.optional(),
  branchIds: z.array(uuid).min(1).optional(),
  unlockPin: z.boolean().optional(),
});

export const settingsSchema = z.object({
  businessName: name.optional(),
  tin: z.string().trim().max(20).nullable().optional(),
  receiptHeader: z.string().max(300).nullable().optional(),
  receiptFooter: z.string().max(300).nullable().optional(),
  idleLockSeconds: z.number().int().min(30).max(3600).optional(),
  pinMaxAttempts: z.number().int().min(3).max(10).optional(),
  pinLockoutSeconds: z.number().int().min(60).max(3600).optional(),
  requireClockInForRegister: z.boolean().optional(),
  blindCloseRequired: z.boolean().optional(),
  allowNegativeStock: z.boolean().optional(),
});

export const gatewaySchema = z.object({
  provider: z.literal("PAYMONGO"),
  isLive: z.boolean(),
  publicKey: z.string().trim().max(200).nullable().optional(),
  secretKey: z.string().trim().min(10).max(200),
  webhookSecret: z.string().trim().min(5).max(200),
  webhookId: z.string().trim().max(200).nullable().optional(),
});

export const stockAdjustSchema = z.object({
  idempotencyKey: uuid,
  branchId: uuid,
  productId: uuid,
  type: z.enum(["RESTOCK", "SPOILAGE", "ADJUSTMENT"]),
  quantity: qty,
  reasonCode: z.string().trim().min(2).max(40),
  note: z.string().max(200).nullable().optional(),
  unitCost: z.string().regex(/^\d{1,10}(\.\d{1,4})?$/).nullable().optional(),
});

export const reorderSchema = z.object({ branchId: uuid, productId: uuid, reorderPoint: qty.nullable() });
