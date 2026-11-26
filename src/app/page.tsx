import {
  ArrowUpRight,
  Banknote,
  Boxes,
  CalendarClock,
  Check,
  Clock,
  CloudOff,
  Coffee,
  Home,
  Layers,
  LineChart,
  Minus,
  Play,
  Plus,
  Printer,
  QrCode,
  Receipt,
  ShieldCheck,
  ShoppingBasket,
  Smartphone,
  Users,
  Utensils,
  Zap,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { RevealOnScroll } from "@/components/landing/reveal";
import { MODULES, PLANS, type ModuleKey, type Plan } from "@/domain/modules/catalog";

export const metadata: Metadata = {
  title: "Tallyo · Every sale, shift, and ledger in one tally.",
  description: "Tallyo: every sale, shift, and ledger in one tally. Cloud POS for cafés, restaurants, retail and services: VAT and SC/PWD done right, QR Ph payments, inventory, shifts and offline selling.",
};

/** Monthly prices are not decided yet (docs/Modules & Plans.md). null renders "Coming soon". */
const PLAN_PRICE: Record<Plan, string | null> = { STARTER: null, GROWTH: null, PRO: null, ENTERPRISE: null };
const PLAN_COPY: Record<Plan, { name: string; tagline: string; highlight?: boolean }> = {
  STARTER: { name: "Starter", tagline: "One register, the essentials." },
  GROWTH: { name: "Growth", tagline: "Cafés and shops getting busy.", highlight: true },
  PRO: { name: "Pro", tagline: "Kitchens, appointments, branches." },
  ENTERPRISE: { name: "Enterprise", tagline: "Chains and integrations." },
};

const BUSINESSES = [
  { icon: Coffee, name: "Cafés & quick service", text: "Sizes, add-ons, recipes that deduct beans and milk, kitchen tickets." },
  { icon: Utensils, name: "Restaurants", text: "Tables, open tabs, SC/PWD for shared meals, split payments." },
  { icon: ShoppingBasket, name: "Retail & convenience", text: "Barcode scanning, fast checkout, stock levels and reorder alerts." },
  { icon: Smartphone, name: "Gadgets & electronics", text: "Serial and IMEI tracking from stock-in to sale to return." },
  { icon: CalendarClock, name: "Salons & services", text: "Appointments, staff assignment and pay at the counter." },
  { icon: Layers, name: "Your own mix", text: "Start from any preset and switch modules on or off any time." },
];

const FEATURES = [
  { icon: Receipt, title: "VAT and SC/PWD, cent-exact", text: "12% VAT inclusive or exclusive, and the 20% Senior/PWD discount with VAT exemption, including shared meals." },
  { icon: QrCode, title: "QR Ph, e-wallets, cash", text: "PayMongo QR Ph confirms on its own. Split one bill across cash, QR and bank transfer." },
  { icon: CloudOff, title: "Keeps selling offline", text: "Internet down? Keep taking cash. Sales sync when it returns, never twice." },
  { icon: Boxes, title: "Inventory that adds up", text: "Append-only stock ledger. Recipes deduct ingredients; refunds restock." },
  { icon: Banknote, title: "Shifts and cash control", text: "Opening float, cash in/out, blind close with over/short, X and Z readings." },
  { icon: ShieldCheck, title: "Manager approval", text: "Voids, refunds, price changes and drawer opens need a manager PIN. All logged." },
  { icon: Clock, title: "Attendance built in", text: "Clock in, breaks and clock out with a PIN. Late and overtime worked out for you." },
  { icon: Printer, title: "Printers and drawers", text: "58/80 mm thermal printers over USB or Bluetooth; the drawer opens on cash." },
];

const FAQ = [
  { q: "Is it BIR accredited?", a: "Not yet. The data is built BIR-ready: gap-free receipt numbers per register, a grand total that never resets, and X and Z readings. Until accreditation, receipts say they are not valid for claiming input tax." },
  { q: "What hardware do I need?", a: "Any tablet, laptop or PC with Chrome or Edge. Add a USB or Bluetooth thermal printer, a cash drawer and a barcode scanner if you want them." },
  { q: "What happens when the internet goes down?", a: "The register keeps selling for cash. Sales are saved on the device and sent when the connection returns. The official receipt number is assigned at sync so numbering stays gap-free." },
  { q: "Can I turn features off?", a: "Yes. The owner switches modules on and off any time. Turning one off hides it but keeps its data." },
  { q: "How do online payments work?", a: "Connect your own PayMongo account in Settings. Customers scan a QR Ph code on the register and the sale completes when the payment is confirmed." },
];

function availabilityFor(plan: Plan) {
  const keys = Object.keys(MODULES) as ModuleKey[];
  return {
    included: keys.filter((k) => MODULES[k].plans[plan] === "included").map((k) => MODULES[k].label),
    addons: keys.filter((k) => MODULES[k].plans[plan] === "addon").map((k) => MODULES[k].label),
  };
}

const container = "mx-auto w-full max-w-6xl px-5 sm:px-8";
const pillWhite = "inline-flex h-12 items-center justify-center gap-2 rounded-full bg-primary px-6 font-medium text-primary-foreground transition-opacity duration-150 hover:opacity-90";
const pillDark = "inline-flex h-12 items-center justify-center gap-2 rounded-full border border-border bg-card/60 px-6 font-medium transition-colors duration-150 hover:bg-muted";
const pillLime = "inline-flex h-10 items-center justify-center rounded-full bg-charge px-5 text-sm font-semibold text-charge-foreground transition-opacity duration-150 hover:opacity-90";

export default function LandingPage() {
  return (
    <div className="bg-orbit min-h-dvh">
      <RevealOnScroll />
      {/* ---------------- nav ---------------- */}
      <header className="glass sticky top-0 z-30 border-b border-border/60">
        <nav className={`${container} flex h-16 items-center gap-6`} aria-label="Main">
          <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
            <span className="size-2 rounded-full bg-charge shadow-[0_0_10px_#a3e635]" aria-hidden />
            TALLYO
          </Link>
          <div className="mx-auto hidden items-center gap-8 text-sm text-muted-foreground md:flex">
            <a href="#features" className="hover:text-foreground">Features</a>
            <a href="#businesses" className="hover:text-foreground">Businesses</a>
            <a href="#pricing" className="hover:text-foreground">Pricing</a>
            <a href="#faq" className="hover:text-foreground">FAQ</a>
          </div>
          <div className="ml-auto flex items-center gap-4 md:ml-0">
            <Link href="/admin/login" className="text-sm text-muted-foreground hover:text-foreground">
              Log in
            </Link>
            <Link href="/signup" className={pillLime}>
              Get started
            </Link>
          </div>
        </nav>
      </header>

      <main>
        {/* ---------------- hero ---------------- */}
        <section className={`${container} flex flex-col items-center pt-16 text-center sm:pt-24`}>
          <p className="anim-fade-up glow-lime inline-flex items-center gap-2 rounded-full bg-charge/5 px-4 py-1.5 text-xs font-semibold uppercase tracking-[0.2em] text-charge">
            <span className="anim-pulse-dot size-1.5 rounded-full bg-charge" aria-hidden /> Register online · works offline
          </p>
          <h1 style={{ animationDelay: "120ms" }} className="anim-fade-up mt-8 text-5xl font-semibold leading-[1.02] tracking-[-0.04em] sm:text-7xl lg:text-8xl">
            Every sale, shift, and ledger
            <br />
            <span className="text-muted-foreground/70">in one </span>
            <span className="text-gradient-lime anim-pan">tally.</span>
          </h1>
          <p style={{ animationDelay: "260ms" }} className="anim-fade-up mt-8 max-w-xl text-lg text-muted-foreground">
            Tallyo is one cloud register for cafés, restaurants, shops and services. VAT and SC/PWD done right, QR Ph payments, stock, shifts and staff, on any tablet or PC.
          </p>
          <div style={{ animationDelay: "380ms" }} className="anim-fade-up mt-10 flex flex-wrap justify-center gap-3">
            <Link href="/signup" className={pillWhite}>
              Start selling <ArrowUpRight className="size-4" aria-hidden />
            </Link>
            <Link href="/pos" className={pillDark}>
              <span className="flex size-5 items-center justify-center rounded-full border border-charge text-charge">
                <Play className="size-2.5 fill-current" aria-hidden />
              </span>
              Try the register
            </Link>
          </div>
          <DashboardMockup />
        </section>

        {/* ---------------- stats ---------------- */}
        <section className={`${container} reveal mt-20 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border bg-border md:grid-cols-4`}>
          {[
            ["12%", "VAT, inclusive or exclusive"],
            ["20%", "SC/PWD with VAT exemption"],
            ["0 gaps", "in receipt numbers per register"],
            ["X & Z", "readings with grand total"],
          ].map(([big, small]) => (
            <div key={big} className="bg-card p-6">
              <p className="text-3xl font-semibold tracking-tight">{big}</p>
              <p className="mt-1 text-sm text-muted-foreground">{small}</p>
            </div>
          ))}
        </section>

        {/* ---------------- features ---------------- */}
        <section id="features" className={`${container} scroll-mt-20 py-28`}>
          <SectionTitle eyebrow="Features" title="Everything the counter needs." muted="Nothing it doesn't." />
          <ul className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map((f) => (
              <li key={f.title} className="reveal lift group rounded-2xl border border-border bg-card/70 p-6">
                <span className="flex size-10 items-center justify-center rounded-xl border border-border bg-muted text-charge">
                  <f.icon className="size-5" aria-hidden />
                </span>
                <h3 className="mt-5 font-semibold tracking-tight">{f.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{f.text}</p>
              </li>
            ))}
          </ul>
        </section>

        {/* ---------------- businesses ---------------- */}
        <section id="businesses" className={`${container} scroll-mt-20 pb-28`}>
          <SectionTitle eyebrow="Businesses" title="One system." muted="Set up for yours." />
          <ul className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {BUSINESSES.map((b) => (
              <li key={b.name} className="reveal lift flex gap-4 rounded-2xl border border-border bg-card/70 p-6">
                <b.icon className="size-6 shrink-0 text-charge" aria-hidden />
                <div>
                  <h3 className="font-semibold tracking-tight">{b.name}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{b.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        {/* ---------------- pricing ---------------- */}
        <section id="pricing" className={`${container} scroll-mt-20 pb-28`}>
          <SectionTitle eyebrow="Pricing" title="Plans that grow." muted="Add modules any time." />
          <ul className="mt-14 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {PLANS.map((plan) => {
              const copy = PLAN_COPY[plan];
              const { included, addons } = availabilityFor(plan);
              const price = PLAN_PRICE[plan];
              return (
                <li key={plan} className={`reveal lift relative flex flex-col rounded-2xl border p-6 ${copy.highlight ? "glow-lime border-charge/50 bg-charge/[0.04]" : "border-border bg-card/70"}`}>
                  {copy.highlight ? <span className="absolute -top-3 left-6 rounded-full bg-charge px-3 py-0.5 text-xs font-semibold text-charge-foreground">Most popular</span> : null}
                  <h3 className="text-lg font-semibold tracking-tight">{copy.name}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{copy.tagline}</p>
                  <p className="mt-6 text-3xl font-semibold tracking-tight">
                    {price ?? "Coming soon"}
                    {price ? <span className="text-base font-normal text-muted-foreground"> /mo</span> : null}
                  </p>
                  <ul className="mt-6 flex flex-1 flex-col gap-2.5 text-sm">
                    {included.map((m) => (
                      <li key={m} className="flex gap-2">
                        <Check className="mt-0.5 size-4 shrink-0 text-charge" aria-hidden /> {m}
                      </li>
                    ))}
                    {addons.map((m) => (
                      <li key={m} className="flex gap-2 text-muted-foreground">
                        <Plus className="mt-0.5 size-4 shrink-0" aria-hidden /> {m}
                        <span className="ml-auto text-xs">add-on</span>
                      </li>
                    ))}
                  </ul>
                  <Link href="/signup" className={`mt-8 ${copy.highlight ? pillWhite : pillDark}`}>
                    {plan === "ENTERPRISE" ? "Talk to us" : "Get started"}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>

        {/* ---------------- FAQ ---------------- */}
        <section id="faq" className={`${container} scroll-mt-20 pb-28`}>
          <SectionTitle eyebrow="FAQ" title="Questions owners ask." />
          <div className="mx-auto mt-14 max-w-3xl divide-y divide-border rounded-2xl border border-border bg-card/70">
            {FAQ.map((f) => (
              <details key={f.q} className="group px-6">
                <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-4 py-4 font-medium">
                  {f.q}
                  <Plus className="size-5 shrink-0 text-charge group-open:hidden" aria-hidden />
                  <Minus className="hidden size-5 shrink-0 text-charge group-open:block" aria-hidden />
                </summary>
                <p className="pb-5 text-muted-foreground">{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* ---------------- CTA ---------------- */}
        <section className={`${container} pb-24`}>
          <div className="reveal relative overflow-hidden rounded-3xl border border-border bg-card px-8 py-16 text-center">
            <div className="anim-glow pointer-events-none absolute inset-x-0 -top-24 mx-auto h-48 w-2/3 rounded-full bg-charge/20 blur-3xl" aria-hidden />
            <h2 className="relative text-4xl font-semibold tracking-[-0.03em] sm:text-5xl">
              Ready for a <span className="text-gradient-lime">faster counter?</span>
            </h2>
            <p className="relative mx-auto mt-4 max-w-lg text-muted-foreground">Set up your business in minutes and ring up your first sale today.</p>
            <div className="relative mt-8 flex flex-wrap justify-center gap-3">
              <Link href="/signup" className={pillWhite}>
                Start selling <ArrowUpRight className="size-4" aria-hidden />
              </Link>
              <Link href="/pos" className={pillDark}>
                Open the register
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className={`${container} flex flex-col gap-4 py-8 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between`}>
          <p className="flex items-center gap-2">
            <span className="size-1.5 rounded-full bg-charge" aria-hidden /> © {new Date().getFullYear()} Tallyo · Every sale, shift, and ledger in one tally.
          </p>
          <div className="flex gap-6">
            <Link href="/pos" className="hover:text-foreground">Register</Link>
            <Link href="/admin" className="hover:text-foreground">Back office</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

function SectionTitle({ eyebrow, title, muted }: { eyebrow: string; title: string; muted?: string }) {
  return (
    <div className="reveal text-center">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-charge">{eyebrow}</p>
      <h2 className="mt-4 text-4xl font-semibold tracking-[-0.03em] sm:text-5xl">
        {title} {muted ? <span className="text-muted-foreground/70">{muted}</span> : null}
      </h2>
    </div>
  );
}

/** Static illustration of the back-office dashboard (pure markup, decorative). */
function DashboardMockup() {
  const bars = [38, 52, 44, 61, 57, 72, 66, 80, 74, 91, 84, 96];
  return (
    <div aria-hidden style={{ animationDelay: "520ms" }} className="anim-fade-up relative mt-20 w-full max-w-5xl select-none">
      <div className="anim-glow pointer-events-none absolute inset-x-10 -top-10 h-40 rounded-full bg-charge/10 blur-3xl" />
      <div className="anim-float glass relative flex gap-4 rounded-2xl border border-border p-4 text-left shadow-2xl">
        <span className="sweep" />
        <div className="hidden flex-col gap-3 sm:flex">
          {[Home, LineChart, Users, Boxes].map((I, i) => (
            <span key={i} className={`flex size-9 items-center justify-center rounded-lg border ${i === 0 ? "border-charge/50 bg-charge/10 text-charge" : "border-border text-muted-foreground"}`}>
              <I className="size-4" />
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Today&apos;s net sales</p>
              <p className="mt-1 text-3xl font-semibold tracking-tight tabular">
                ₱24,592<span className="text-charge">.00</span>
              </p>
            </div>
            <span className="rounded-md border border-charge/30 bg-charge/10 px-2 py-1 text-xs font-semibold text-charge">+12.4%</span>
          </div>
          <div className="mt-5 grid gap-3 md:grid-cols-3">
            <div className="rounded-xl border border-border bg-background/60 p-4 md:col-span-2">
              <p className="text-xs text-muted-foreground">Sales by hour</p>
              <div className="mt-4 flex h-28 items-end gap-1.5">
                {bars.map((h, i) => (
                  <span key={i} className={`anim-bar flex-1 rounded-t ${i === bars.length - 1 ? "bg-charge" : "bg-charge/25"}`} style={{ height: `${h}%`, animationDelay: `${800 + i * 60}ms` }} />
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-3">
              <div className="rounded-xl border border-border bg-background/60 p-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  Transactions <Zap className="size-3.5 text-charge" />
                </div>
                <p className="mt-1 text-2xl font-semibold tabular">186</p>
              </div>
              <div className="rounded-xl border border-border bg-background/60 p-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  QR Ph share <QrCode className="size-3.5 text-charge" />
                </div>
                <p className="mt-1 text-2xl font-semibold tabular">41%</p>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-background to-transparent" />
    </div>
  );
}
