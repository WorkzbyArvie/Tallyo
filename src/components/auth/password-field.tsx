"use client";

import { Check, Circle, Eye, EyeOff, X } from "lucide-react";
import { useId, useState, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/** Password rules shown to the user. The server applies the same rules (registration.ts). */
export function passwordRules(pw: string, context: { email?: string; name?: string } = {}) {
  const local = context.email?.split("@")[0]?.toLowerCase() ?? "";
  const name = context.name?.trim().toLowerCase() ?? "";
  const lower = pw.toLowerCase();
  return [
    { id: "len", ok: pw.length >= 10, label: "At least 10 characters" },
    { id: "case", ok: /[a-z]/.test(pw) && /[A-Z]/.test(pw), label: "Upper and lowercase letters" },
    { id: "num", ok: /\d/.test(pw), label: "At least one number" },
    { id: "sym", ok: /[^A-Za-z0-9]/.test(pw), label: "At least one symbol (e.g. ! @ # $)" },
    { id: "personal", ok: pw.length > 0 && !(local.length >= 3 && lower.includes(local)) && !(name.length >= 3 && lower.includes(name)), label: "Doesn't contain your name or email" },
  ];
}

const LEVELS = [
  { label: "Too weak", bar: "bg-destructive", text: "text-destructive" },
  { label: "Weak", bar: "bg-destructive", text: "text-destructive" },
  { label: "Fair", bar: "bg-warning", text: "text-warning" },
  { label: "Good", bar: "bg-charge/70", text: "text-charge" },
  { label: "Strong", bar: "bg-charge", text: "text-charge" },
];

export function PasswordField({
  label,
  hint,
  error,
  className,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: string; hint?: string; error?: string | null }) {
  const [show, setShow] = useState(false);
  const id = useId();
  const descId = `${id}-desc`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={show ? "text" : "password"}
          spellCheck={false}
          autoCapitalize="none"
          aria-invalid={error ? true : undefined}
          aria-describedby={hint || error ? descId : undefined}
          className={cn("h-12 w-full rounded-lg border-2 border-input bg-card pl-3 pr-14 text-base text-card-foreground aria-[invalid=true]:border-destructive", className)}
          {...props}
        />
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          aria-label={show ? "Hide password" : "Show password"}
          aria-pressed={show}
          className="absolute right-1 top-1/2 flex size-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
        >
          {show ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}
        </button>
      </div>
      {error ? (
        <p id={descId} className="text-sm font-semibold text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p id={descId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** Strength meter + live checklist (pending = neutral circle, met = lime check, missed after typing = red x). */
export function PasswordGuidelines({ password, email, name }: { password: string; email?: string; name?: string }) {
  const rules = passwordRules(password, { email, name });
  const met = rules.filter((r) => r.ok).length;
  const level = password ? LEVELS[Math.min(4, Math.max(0, met - 1 + (password.length >= 14 && met === 5 ? 1 : 0)))]! : null;
  return (
    <div className="rounded-xl border border-border bg-background/60 p-3" aria-live="polite">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold uppercase tracking-[0.15em] text-muted-foreground">Password strength</span>
        <span className={cn("font-semibold", level?.text ?? "text-muted-foreground")}>{level?.label ?? "Not set"}</span>
      </div>
      <div className="mt-2 grid grid-cols-5 gap-1" aria-hidden>
        {rules.map((_, i) => (
          <span key={i} className={cn("h-1.5 rounded-full transition-colors duration-300", password && i < met ? level!.bar : "bg-muted")} />
        ))}
      </div>
      <ul className="mt-3 grid gap-1.5 text-sm sm:grid-cols-2" aria-label="Password requirements">
        {rules.map((r) => (
          <li key={r.id} className={cn("flex items-start gap-2", r.ok ? "text-charge" : password ? "text-foreground" : "text-muted-foreground")}>
            {r.ok ? (
              <Check className="mt-0.5 size-4 shrink-0" aria-hidden />
            ) : password ? (
              <X className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
            ) : (
              <Circle className="mt-0.5 size-4 shrink-0" aria-hidden />
            )}
            <span>
              {r.label}
              <span className="sr-only">{r.ok ? " (met)" : " (not met)"}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">Tip: a short phrase like <span className="text-foreground">Kape&amp;Pandesal-2026</span> is easy to remember and hard to guess. Don&apos;t reuse a password from another site.</p>
    </div>
  );
}

export function MatchHint({ password, confirm }: { password: string; confirm: string }) {
  if (!confirm) return null;
  const ok = password === confirm;
  return (
    <p className={cn("flex items-center gap-1.5 text-sm", ok ? "text-charge" : "text-destructive")} role="status">
      {ok ? <Check className="size-4" aria-hidden /> : <X className="size-4" aria-hidden />} {ok ? "Passwords match" : "Passwords don't match yet"}
    </p>
  );
}
