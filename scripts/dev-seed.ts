/**
 * Local demo database (no Supabase needed):
 *   pnpm dev:seed   -> creates .pglite/ with schema, RLS, a demo café, catalog, stock, a terminal
 *   pnpm dev        -> open http://localhost:3000/pos/setup and paste the printed device token
 *
 * Writes throwaway dev secrets to .env.development.local (gitignored). Never touches DATABASE_URL.
 * Run with: tsx --conditions=react-server scripts/dev-seed.ts
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PrismaClient } from "@prisma/client";
import { PrismaPGlite } from "pglite-prisma-adapter";

const DIR = ".pglite";
const ENV_FILE = ".env.development.local";

async function main() {
  if (process.argv.includes("--reset") && existsSync(DIR)) rmSync(DIR, { recursive: true, force: true });
  if (existsSync(DIR)) {
    console.log(`${DIR} already exists. Re-run with --reset to start over.`);
    return;
  }

  // Dev secrets (kept stable across seeds so PIN hashes stay valid).
  const env: Record<string, string> = existsSync(ENV_FILE)
    ? Object.fromEntries(
        readFileSync(ENV_FILE, "utf8")
          .split(/\r?\n/)
          .filter((l) => l.includes("=") && !l.startsWith("#"))
          .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]),
      )
    : {};
  const b64 = () => randomBytes(32).toString("base64");
  env.POS_DEV_PGLITE = DIR;
  env.PIN_PEPPER ??= b64();
  env.SESSION_SECRET ??= b64();
  env.KEK_CURRENT_VERSION ??= "1";
  env.KEK_V1 ??= b64();
  writeFileSync(ENV_FILE, `# Local demo only (pnpm dev:seed). Gitignored.\n${Object.entries(env).map(([k, v]) => `${k}="${v}"`).join("\n")}\n`);
  Object.assign(process.env, env);

  const pg = new PGlite(DIR);
  await pg.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  `);
  await pg.exec(readFileSync("prisma/migrations/00000000000000_init/migration.sql", "utf8").replace(/CREATE EXTENSION[^;]*;/g, ""));
  await pg.exec(`GRANT USAGE ON SCHEMA public, auth TO authenticated, anon;
                 GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated, anon;`);
  await pg.exec(readFileSync("prisma/sql/rls.sql", "utf8"));

  const prisma = new PrismaClient({ adapter: new PrismaPGlite(pg) as never });
  (globalThis as unknown as { prisma: PrismaClient }).prisma = prisma;

  const { provisionTenant } = await import("../src/server/services/onboarding");
  const { hashPin, newOpaqueToken } = await import("../src/server/security/crypto");
  const { adjustStock } = await import("../src/server/services/stock");

  const r = await provisionTenant({
    businessName: "Kape Uno (Demo)",
    slug: "kape-uno-demo",
    preset: "CAFE_QSR",
    plan: "GROWTH",
    owner: { authUserId: "00000000-0000-4000-8000-000000000001", displayName: "Ana (Owner)", email: "owner@demo.local", pin: "246810" },
    branch: { name: "Main Branch", code: "MAIN", address: "Makati City" },
  });
  const t = r.tenantId;

  // Manual-transfer payments are handy in a demo; Café preset leaves them off.
  await prisma.tenantModuleConfig.update({ where: { tenantId_moduleKey: { tenantId: t, moduleKey: "MANUAL_DIGITAL_PAYMENTS" } }, data: { enabled: true } });
  await prisma.tenantModuleConfig.update({ where: { tenantId_moduleKey: { tenantId: t, moduleKey: "BARCODE_SCAN" } }, data: { enabled: true } });
  // Offline selling is part of the café preset; make sure it is on for the demo.
  await prisma.tenantModuleConfig.updateMany({ where: { tenantId: t, moduleKey: "OFFLINE_MODE" }, data: { enabled: true } });
  await prisma.tenantSettings.update({ where: { tenantId: t }, data: { receiptHeader: "123 Ayala Ave, Makati City\nTel 0917 000 0000", receiptFooter: "Salamat po! Come again." } });
  await prisma.tenant.update({ where: { id: t }, data: { tin: "000-123-456-00000" } });

  const pepper = Buffer.from(env.PIN_PEPPER, "base64");
  const role = async (name: string) => (await prisma.role.findFirstOrThrow({ where: { tenantId: t, name } })).id;
  await prisma.staff.create({ data: { tenantId: t, roleId: await role("CASHIER"), employeeCode: "0002", displayName: "Ben (Cashier)", pinHash: await hashPin("1357", pepper), branches: { create: { branchId: r.branchId } } } });
  await prisma.staff.create({ data: { tenantId: t, roleId: await role("MANAGER"), employeeCode: "0003", displayName: "Carla (Manager)", pinHash: await hashPin("8642", pepper), branches: { create: { branchId: r.branchId } } } });

  const { token, hash } = newOpaqueToken();
  const terminal = await prisma.terminal.create({ data: { tenantId: t, branchId: r.branchId, name: "Counter 1", code: "C1", deviceTokenHash: hash } });

  // ---- catalog ----
  const unit = async (code: string) => (await prisma.unitOfMeasure.findFirstOrThrow({ where: { tenantId: t, code } })).id;
  const cat = async (name: string) => (await prisma.category.findFirstOrThrow({ where: { tenantId: t, name } })).id;
  const [pc, g, ml] = [await unit("pc"), await unit("g"), await unit("ml")];

  const ingredient = (sku: string, name: string, baseUnitId: string) =>
    prisma.product.create({ data: { tenantId: t, categoryId: null, baseUnitId, sku, name, price: "0", isSellable: false, scPwdEligible: false } });
  const beans = await ingredient("ING-BEANS", "Espresso beans", g);
  const milk = await ingredient("ING-MILK", "Fresh milk", ml);
  const oat = await ingredient("ING-OAT", "Oat milk", ml);

  const sizes = await prisma.modifierGroup.create({
    data: { tenantId: t, name: "Size", minSelect: 1, maxSelect: 1, modifiers: { create: [{ name: "12 oz", priceDelta: "0", sortOrder: 0 }, { name: "16 oz", priceDelta: "20.00", sortOrder: 1 }] } },
  });
  const extras = await prisma.modifierGroup.create({
    data: {
      tenantId: t,
      name: "Add-ons",
      minSelect: 0,
      maxSelect: 3,
      modifiers: {
        create: [
          { name: "Extra shot", priceDelta: "35.00", stockProductId: beans.id, stockQuantity: "18", sortOrder: 0 },
          { name: "Oat milk", priceDelta: "30.00", stockProductId: oat.id, stockQuantity: "200", sortOrder: 1 },
          { name: "Vanilla syrup", priceDelta: "25.00", sortOrder: 2 },
        ],
      },
    },
  });

  const drink = async (sku: string, name: string, price: string, recipe: { id: string; unit: string; qty: string }[], barcode?: string) => {
    const p = await prisma.product.create({
      data: {
        tenantId: t,
        categoryId: await cat("Coffee"),
        baseUnitId: pc,
        sku,
        barcode: barcode ?? null,
        name,
        price,
        isRecipe: recipe.length > 0,
        recipe: { create: recipe.map((r) => ({ ingredientId: r.id, unitId: r.unit, quantity: r.qty })) },
      },
    });
    await prisma.productModifierGroup.createMany({ data: [{ productId: p.id, modifierGroupId: sizes.id, sortOrder: 0 }, { productId: p.id, modifierGroupId: extras.id, sortOrder: 1 }] });
    return p;
  };
  await drink("AMER", "Americano", "120.00", [{ id: beans.id, unit: g, qty: "18" }]);
  await drink("LATTE", "Café Latte", "150.00", [{ id: beans.id, unit: g, qty: "18" }, { id: milk.id, unit: ml, qty: "200" }]);
  await drink("CAPP", "Cappuccino", "150.00", [{ id: beans.id, unit: g, qty: "18" }, { id: milk.id, unit: ml, qty: "150" }]);
  await drink("SPAN", "Spanish Latte", "170.00", [{ id: beans.id, unit: g, qty: "18" }, { id: milk.id, unit: ml, qty: "180" }]);
  await drink("MOCHA", "Mocha", "165.00", [{ id: beans.id, unit: g, qty: "18" }, { id: milk.id, unit: ml, qty: "180" }]);

  const simple = async (category: string, sku: string, name: string, price: string, barcode: string, taxType: "VATABLE" | "VAT_EXEMPT" = "VATABLE") =>
    prisma.product.create({ data: { tenantId: t, categoryId: await cat(category), baseUnitId: pc, sku, barcode, name, price, taxType } });
  await simple("Non-Coffee", "MATCHA", "Matcha Latte", "160.00", "4800000000017");
  await simple("Non-Coffee", "CHOCO", "Hot Chocolate", "140.00", "4800000000024");
  await simple("Pastries", "CROIS", "Butter Croissant", "95.00", "4800000000031");
  await simple("Pastries", "ENSA", "Ensaymada", "75.00", "4800000000048");
  await simple("Pastries", "BANANA", "Banana Bread", "85.00", "4800000000055");
  await simple("Pastries", "BOOK", "Coffee Table Book", "450.00", "9789710000016", "VAT_EXEMPT");

  // ---- opening stock via the ledger ----
  const ownerCtx = { tenantId: t, branchId: r.branchId, terminalId: terminal.id, staffId: r.ownerStaffId, permissions: ["stock.adjust"] };
  for (const [p, q] of [[beans, "5000"], [milk, "10000"], [oat, "3000"]] as const) {
    await adjustStock(ownerCtx, { idempotencyKey: crypto.randomUUID(), productId: p.id, type: "RESTOCK", quantity: q, reasonCode: "OPENING" });
  }
  for (const p of await prisma.product.findMany({ where: { tenantId: t, isSellable: true, isRecipe: false } })) {
    await adjustStock(ownerCtx, { idempotencyKey: crypto.randomUUID(), productId: p.id, type: "RESTOCK", quantity: "40", reasonCode: "OPENING" });
  }

  // Reorder points so the dashboard's low-stock card has something to show.
  const reorder = async (productId: string, point: string) =>
    prisma.stockLevel.update({ where: { branchId_productId: { branchId: r.branchId, productId } }, data: { reorderPoint: point } });
  await reorder(beans.id, "1500");
  await reorder(milk.id, "3000");
  await reorder(oat.id, "3500"); // already below: shows as low stock

  await prisma.$disconnect();
  await pg.close();

  console.log(`
Demo database ready in ${DIR}/  (secrets in ${ENV_FILE})

  1. pnpm dev
  2. Open http://localhost:3000/pos/setup and paste this device token:

     ${token}

  Staff PINs:  Ana (Owner) 246810   ·   Carla (Manager) 8642   ·   Ben (Cashier) 1357

  Back office: http://localhost:3000/admin
               email owner@demo.local, password = Ana's PIN 246810 (demo only)
  Barcodes to try in Scan mode: 4800000000031 (Croissant), 9789710000016 (VAT-exempt book)
`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
