// Shapes returned by /api/pos/*. Decimals arrive as strings.

export type ModuleKey = string;

export interface Modifier {
  id: string;
  name: string;
  priceDelta: string;
}
export interface ModifierGroup {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  modifiers: Modifier[];
}
export interface Product {
  id: string;
  categoryId: string | null;
  sku: string;
  barcode: string | null;
  name: string;
  price: string;
  taxType: "VATABLE" | "VAT_EXEMPT" | "ZERO_RATED";
  scPwdEligible: boolean;
  requiresSerial: boolean;
  imageUrl: string | null;
  modifierGroups: ModifierGroup[];
}
export interface StaffSummary {
  id: string;
  displayName: string;
  role: string;
}
export interface Bootstrap {
  tenant: { name: string; tin: string | null; vatRegistered: boolean };
  branch: { id: string; name: string; address: string | null };
  terminal: { id: string; name: string; code: string };
  settings: {
    currency: string;
    priceMode: "VAT_INCLUSIVE" | "VAT_EXCLUSIVE";
    vatRate: string;
    scPwdDiscountRate: string;
    idleLockSeconds: number;
    requireClockInForRegister: boolean;
    blindCloseRequired: boolean;
    receiptHeader: string | null;
    receiptFooter: string | null;
    posLayout: { defaultMode?: "grid" | "scan"; defaultOrderType?: OrderType; tileSize?: "sm" | "md" | "lg" };
  };
  modules: ModuleKey[];
  staff: StaffSummary[];
  categories: { id: string; name: string }[];
  products: Product[];
  shift: { id: string; openedAt: string; openingFloat: string; openedBy: { displayName: string } } | null;
}

export interface SessionStaff {
  id: string;
  displayName: string;
  permissions: string[];
}

export type OrderType = "DINE_IN" | "TAKEOUT" | "DELIVERY" | "RETAIL" | "SERVICE";

export interface OrderPayment {
  id: string;
  method: "CASH" | "GATEWAY" | "MANUAL_DIGITAL";
  status: string;
  amountApplied: string;
  amountTendered: string;
  changeGiven: string;
  providerMethod: string | null;
  referenceNumber: string | null;
}
export interface OrderDto {
  id: string;
  orderNumber: string;
  status: "OPEN" | "PARKED" | "PARTIALLY_PAID" | "COMPLETED" | "VOIDED" | "PARTIALLY_REFUNDED" | "REFUNDED";
  version: number;
  totalAmount: string;
  amountPaid: string;
  amountDue: string;
  vatableSales: string;
  vatAmount: string;
  vatExemptSales: string;
  zeroRatedSales: string;
  discountTotal: string;
  scPwdDiscountTotal: string;
  receiptNumber: string | null;
  payments: OrderPayment[];
  lines: { id: string; productName: string; quantity: string; lineTotal: string; modifiers: { name: string }[] }[];
}

export interface GatewayPaymentDto {
  id: string;
  orderId: string;
  status: "PENDING" | "CAPTURED" | "FAILED" | "EXPIRED" | "CANCELLED" | string;
  amountApplied: string;
  qrImage: string | null;
  checkoutUrl: string | null;
  expiresAt: string | null;
  failureReason: string | null;
}

export interface Override {
  managerStaffId: string;
  pin: string;
}
