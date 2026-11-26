import { NoAccess, PageHeader } from "@/components/admin/ui";
import { loadPage } from "@/server/admin";
import { listStaff } from "@/server/services/backoffice";
import { StaffManager } from "./staff-manager";

export default async function StaffPage() {
  const res = await loadPage((ctx) => listStaff(ctx));
  if (res.forbidden) return <NoAccess what="staff" />;
  return (
    <>
      <PageHeader title="Staff" description="Everyone who can use a register. Staff sign in with a PIN at the register; owners and managers with an email also get the back office." />
      <StaffManager {...res.data} meId={res.ctx.staffId} />
    </>
  );
}
