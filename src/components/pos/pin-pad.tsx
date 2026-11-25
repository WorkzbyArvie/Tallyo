"use client";

import { Delete } from "lucide-react";
import { useEffect } from "react";
import { cn } from "@/lib/utils";

/**
 * Touch PIN pad (4–6 digits). Also accepts the physical keyboard. Digits are never
 * shown — only filled dots — and the value lives only in component state.
 */
export function PinPad({
  value,
  onChange,
  onSubmit,
  disabled,
  label = "PIN",
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  disabled?: boolean;
  label?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (disabled) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (/^\d$/.test(e.key) && value.length < 6) onChange(value + e.key);
      else if (e.key === "Backspace") onChange(value.slice(0, -1));
      else if (e.key === "Enter" && value.length >= 4) onSubmit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [value, onChange, onSubmit, disabled]);

  const key = (k: string) => (
    <button
      key={k}
      type="button"
      disabled={disabled || value.length >= 6}
      onClick={() => onChange(value + k)}
      className="h-16 cursor-pointer rounded-lg bg-muted font-heading text-2xl font-semibold transition-colors duration-150 hover:bg-border disabled:opacity-50"
    >
      {k}
    </button>
  );

  return (
    <div className="flex w-full max-w-xs flex-col items-center gap-5">
      <div className="flex h-6 items-center gap-3" role="img" aria-label={`${label}: ${value.length} of up to 6 digits entered`}>
        {Array.from({ length: 6 }, (_, i) => (
          <span key={i} className={cn("size-4 rounded-full border-2 border-foreground", i < value.length ? "bg-foreground" : i >= 4 ? "border-dashed opacity-40" : "")} />
        ))}
      </div>
      <div className="grid w-full grid-cols-3 gap-3">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map(key)}
        <button
          type="button"
          onClick={() => onChange(value.slice(0, -1))}
          disabled={disabled || !value}
          aria-label="Delete last digit"
          className="flex h-16 cursor-pointer items-center justify-center rounded-lg bg-muted hover:bg-border disabled:opacity-50"
        >
          <Delete className="size-7" aria-hidden />
        </button>
        {key("0")}
        <button
          type="button"
          onClick={onSubmit}
          disabled={disabled || value.length < 4}
          className="h-16 cursor-pointer rounded-lg bg-charge font-heading text-lg font-semibold text-charge-foreground hover:opacity-90 disabled:opacity-50"
        >
          Enter
        </button>
      </div>
    </div>
  );
}
