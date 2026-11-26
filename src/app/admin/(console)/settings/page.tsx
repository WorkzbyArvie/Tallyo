import { headers } from "next/headers";
import { NoAccess, PageHeader } from "@/components/admin/ui";
import { loadPage } from "@/server/admin";
import { getSettings } from "@/server/services/backoffice";
import { GatewayForm, SettingsForm } from "./settings-forms";

export default async function SettingsPage() {
  const res = await loadPage((ctx) => getSettings(ctx));
  if (res.forbidden) return <NoAccess what="settings" />;
  const { tenant, settings, subscription, credentials } = res.data;
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;

  return (
    <>
      <PageHeader title="Settings" description={`Plan: ${subscription?.plan ?? "—"} (${subscription?.status?.toLowerCase() ?? "—"}).`} />
      <div className="grid gap-6 2xl:grid-cols-2">
        <SettingsForm
          initial={{
            businessName: tenant.name,
            tin: tenant.tin ?? "",
            receiptHeader: settings.receiptHeader ?? "",
            receiptFooter: settings.receiptFooter ?? "",
            idleLockSeconds: settings.idleLockSeconds,
            pinMaxAttempts: settings.pinMaxAttempts,
            pinLockoutSeconds: settings.pinLockoutSeconds,
            requireClockInForRegister: settings.requireClockInForRegister,
            blindCloseRequired: settings.blindCloseRequired,
            allowNegativeStock: settings.allowNegativeStock,
          }}
          fixed={{ vatRegistered: tenant.vatRegistered, priceMode: settings.priceMode, vatRate: settings.vatRate, scPwdRate: settings.scPwdDiscountRate }}
        />
        <GatewayForm webhookUrl={`${origin}/api/webhooks/paymongo/${tenant.id}`} configured={credentials.map((c) => ({ isLive: c.isLive, publicKey: c.publicKey, updatedAt: c.updatedAt }))} />
      </div>
    </>
  );
}
