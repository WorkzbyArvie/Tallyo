import { MonitorSmartphone, Store } from "lucide-react";
import Link from "next/link";

export default function HomePage() {
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="flex w-full max-w-2xl flex-col gap-6">
        <div>
          <h1 className="font-heading text-3xl font-semibold">Integrated POS</h1>
          <p className="mt-1 text-muted-foreground">Choose where to go.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Link href="/pos" className="flex min-h-36 flex-col gap-2 rounded-lg border-2 border-border bg-card p-5 transition-colors duration-150 hover:bg-muted">
            <MonitorSmartphone className="size-8" aria-hidden />
            <span className="font-heading text-xl font-semibold">Register</span>
            <span className="text-muted-foreground">Sell, take payments, shifts. For a paired device.</span>
          </Link>
          <Link href="/admin" className="flex min-h-36 flex-col gap-2 rounded-lg border-2 border-border bg-card p-5 transition-colors duration-150 hover:bg-muted">
            <Store className="size-8" aria-hidden />
            <span className="font-heading text-xl font-semibold">Back office</span>
            <span className="text-muted-foreground">Sales, inventory, staff, modules and settings. For owners and managers.</span>
          </Link>
        </div>
      </div>
    </main>
  );
}
