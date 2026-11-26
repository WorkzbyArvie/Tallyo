"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { ErrorText, selectCls, useAction } from "@/components/admin/client";
import { Badge, Table, td } from "@/components/admin/ui";
import { api } from "@/components/pos/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";

interface StaffRow {
  id: string;
  employeeCode: string;
  displayName: string;
  email: string | null;
  status: "ACTIVE" | "SUSPENDED" | "ARCHIVED";
  pinLockedUntil: string | null;
  hasPin: boolean;
  backOffice: boolean;
  role: { id: string; name: string };
  branchIds: string[];
}
interface Props {
  staff: StaffRow[];
  roles: { id: string; name: string }[];
  branches: { id: string; name: string }[];
  meId: string;
}

const STATUS_TONE = { ACTIVE: "good", SUSPENDED: "warn", ARCHIVED: "muted" } as const;
const STATUS_LABEL = { ACTIVE: "Active", SUSPENDED: "Suspended", ARCHIVED: "Archived" } as const;

export function StaffManager({ staff, roles, branches, meId }: Props) {
  const [editing, setEditing] = useState<StaffRow | "new" | null>(null);
  const now = Date.now();

  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button variant="primary" onClick={() => setEditing("new")}>
          <Plus aria-hidden /> Add staff
        </Button>
      </div>
      <Table head={["Name", "Code", "Role", "Branches", "Status", "Access", ""]} empty={staff.length ? false : "No staff yet."}>
        {staff.map((s) => (
          <tr key={s.id}>
            <td className={`${td} font-semibold`}>
              {s.displayName}
              {s.id === meId ? <span className="ml-2 text-xs text-muted-foreground">(you)</span> : null}
            </td>
            <td className={td}>{s.employeeCode}</td>
            <td className={td}>{s.role.name}</td>
            <td className={td}>{branches.filter((b) => s.branchIds.includes(b.id)).map((b) => b.name).join(", ") || "—"}</td>
            <td className={td}>
              <Badge tone={STATUS_TONE[s.status]}>{STATUS_LABEL[s.status]}</Badge>
              {s.pinLockedUntil && new Date(s.pinLockedUntil).getTime() > now ? (
                <span className="ml-1">
                  <Badge tone="bad">PIN locked</Badge>
                </span>
              ) : null}
            </td>
            <td className={`${td} text-sm text-muted-foreground`}>{[s.hasPin ? "Register PIN" : null, s.backOffice ? "Back office" : null].filter(Boolean).join(" · ") || "—"}</td>
            <td className="px-3 py-1.5 text-right">
              <Button size="sm" onClick={() => setEditing(s)}>
                Edit
              </Button>
            </td>
          </tr>
        ))}
      </Table>
      {editing ? <StaffDialog key={editing === "new" ? "new" : editing.id} row={editing === "new" ? null : editing} roles={roles} branches={branches} isMe={editing !== "new" && editing.id === meId} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function StaffDialog({ row, roles, branches, isMe, onClose }: { row: StaffRow | null; roles: Props["roles"]; branches: Props["branches"]; isMe: boolean; onClose: () => void }) {
  const [name, setName] = useState(row?.displayName ?? "");
  const [code, setCode] = useState(row?.employeeCode ?? "");
  const [email, setEmail] = useState(row?.email ?? "");
  const [roleId, setRoleId] = useState(row?.role.id ?? roles.find((r) => r.name === "CASHIER")?.id ?? roles[0]?.id ?? "");
  const [status, setStatus] = useState<StaffRow["status"]>(row?.status ?? "ACTIVE");
  const [pin, setPin] = useState("");
  const [branchIds, setBranchIds] = useState<string[]>(row?.branchIds ?? branches.slice(0, 1).map((b) => b.id));
  const { busy, error, setError, call } = useAction();
  const locked = !!row?.pinLockedUntil && new Date(row.pinLockedUntil).getTime() > Date.now();

  const save = async () => {
    if (pin && !/^\d{4,8}$/.test(pin)) return setError("PIN must be 4 to 8 digits");
    if (!branchIds.length) return setError("Assign at least one branch");
    const ok = row
      ? await call(() =>
          api(`/api/admin/staff/${row.id}`, {
            method: "PATCH",
            body: {
              displayName: name.trim() !== row.displayName ? name.trim() : undefined,
              roleId: !isMe && roleId !== row.role.id ? roleId : undefined,
              status: !isMe && status !== row.status ? status : undefined,
              pin: pin || undefined,
              branchIds: branchIds.slice().sort().join() !== row.branchIds.slice().sort().join() ? branchIds : undefined,
            },
          }),
        )
      : await call(() => api("/api/admin/staff", { body: { displayName: name.trim(), employeeCode: code.trim(), roleId, pin, branchIds, email: email.trim() || null } }));
    if (ok) onClose();
  };

  const unlock = async () => {
    if (row && (await call(() => api(`/api/admin/staff/${row.id}`, { method: "PATCH", body: { unlockPin: true } })))) onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent title={row ? `Edit ${row.displayName}` : "Add staff"} description={row ? undefined : "They sign in at the register with this PIN."}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Field label="Display name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoFocus />
          {!row ? (
            <>
              <Field label="Employee code" value={code} onChange={(e) => setCode(e.target.value)} required maxLength={20} />
              <Field label="Email (optional)" type="email" hint="Only needed for back-office access, which is linked through Supabase Auth." value={email} onChange={(e) => setEmail(e.target.value)} />
            </>
          ) : null}
          <label className="flex flex-col gap-1.5 text-sm font-semibold">
            Role
            <select value={roleId} onChange={(e) => setRoleId(e.target.value)} className={selectCls} disabled={isMe}>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            {isMe ? <span className="font-normal text-muted-foreground">You can&apos;t change your own role.</span> : null}
          </label>
          {row ? (
            <label className="flex flex-col gap-1.5 text-sm font-semibold">
              Status
              <select value={status} onChange={(e) => setStatus(e.target.value as StaffRow["status"])} className={selectCls} disabled={isMe}>
                <option value="ACTIVE">Active</option>
                <option value="SUSPENDED">Suspended (can&apos;t sign in)</option>
                <option value="ARCHIVED">Archived (left the business)</option>
              </select>
            </label>
          ) : null}
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-semibold">Branches</legend>
            {branches.map((b) => (
              <label key={b.id} className="flex min-h-11 cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  className="size-5"
                  checked={branchIds.includes(b.id)}
                  onChange={(e) => setBranchIds((ids) => (e.target.checked ? [...ids, b.id] : ids.filter((x) => x !== b.id)))}
                />
                {b.name}
              </label>
            ))}
          </fieldset>
          <Field
            label={row ? "New PIN (leave empty to keep)" : "PIN"}
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
            required={!row}
            hint="4 to 8 digits. Tell it to them in person; it is never shown again."
          />
          <ErrorText error={error} />
          <div className="flex flex-wrap gap-3">
            <Button type="submit" variant="primary" size="lg" disabled={busy || !name.trim() || (!row && (!code.trim() || !pin))} className="flex-1">
              {busy ? "Saving…" : row ? "Save changes" : "Add staff"}
            </Button>
            {locked ? (
              <Button size="lg" onClick={unlock} disabled={busy}>
                Unlock PIN
              </Button>
            ) : null}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
