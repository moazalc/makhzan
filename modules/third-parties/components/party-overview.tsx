import { MoneyPair, moneyText, type MoneyContext } from "@/components/ui/money-pair";
import { worthInMain } from "@/lib/main-money";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, Lock, Mail, MapPin, Phone, Globe, Smartphone } from "lucide-react";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { Locale } from "@/lib/i18n/config";
import type { Calendar } from "@/lib/calendar/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { SectionCard } from "@/components/layout/detail";
import { StatusBadge, type StatusTone } from "@/components/ui/status-badge";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { countryName } from "@/lib/countries";
import { cn } from "@/lib/utils";
import { TrendChart } from "@/components/dashboard/trend-chart";
import { fill, monthName } from "@/components/dashboard/format";
import type { OpenInvoiceRow } from "@/modules/invoices/service";
import type { PartyHistory } from "@/modules/invoices/sales-pulse";
import { dueState, type PartyAging } from "@/modules/invoices/party-aging";
import type { StatementSummary } from "../statement";

// ---------------------------------------------------------------------------
// The party page's Overview tab (2026-09-22 redesign): what this party owes or
// is owed, what makes that up, how much business they do, and what happened
// last — with how to reach them in the sidebar.
//
// Every card is a pure function of data the page fetched behind its own
// permission gate; a card whose data is null is simply not rendered.
// ---------------------------------------------------------------------------

type T = Dictionary["thirdParties"];

/** "3 days ago" — a payment's age is what matters when chasing, not its date. */
export function ago(date: Date | string, now: Date, t: T["overview"]["ago"], locale: Locale) {
  const start = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((start(now) - start(new Date(date))) / 86_400_000);
  if (days <= 0) return t.today;
  if (days === 1) return t.yesterday;
  return fill(t.days, { n: formatNumber(days, locale, { maximumFractionDigits: 0 }) });
}

// --- Balance -------------------------------------------------------------------

export function BalanceCard({
  summary,
  aging,
  lastPayment,
  isVendorOnly,
  now,
  ctx,
  t,
}: {
  summary: StatementSummary;
  aging: PartyAging[];
  lastPayment: { amount: Prisma.Decimal; main: Prisma.Decimal | null; currency: string; date: Date } | null;
  isVendorOnly: boolean;
  now: Date;
  ctx: MoneyContext;
  t: T;
}) {
  const { locale } = ctx;
  const o = t.overview;
  const money = (v: Prisma.Decimal | string, c: string) => moneyText(v, c, ctx);
  const sides = [
    { key: "RECEIVABLE" as const, positions: summary.receivable },
    { key: "PAYABLE" as const, positions: summary.payable },
  ].filter((side) => side.positions.length > 0);

  return (
    <SectionCard title={o.balance}>
      <div className="space-y-4">
        {sides.length === 0 ? (
          <p className="text-muted-foreground">{t.statement.nothingOutstanding}</p>
        ) : (
          sides.map((side) => (
            <div key={side.key}>
              {/* The label is the signal; the colour agrees with it — same
                  pairing as the statement and the credit-balances list. */}
              <p
                className={cn(
                  "text-sm font-medium",
                  side.key === "RECEIVABLE" ? "text-success" : "text-destructive",
                )}
              >
                {t.statement.direction[side.key]}
              </p>
              <div className="flex flex-wrap gap-x-6 gap-y-1">
                {side.positions.map((p) => (
                  <MoneyPair
                    key={p.currency}
                    amount={p.balance}
                    currency={p.currency}
                    main={worthInMain(p.balance, ctx.perMain[p.currency])}
                    ctx={ctx}
                    className={cn(
                      "text-2xl font-semibold",
                      side.key === "RECEIVABLE" ? "text-success" : "text-destructive",
                    )}
                  />
                ))}
              </div>
            </div>
          ))
        )}

        {aging.length > 0 && (
          <div className="space-y-2">
            {aging.map((a) => {
              const share = (v: Prisma.Decimal) =>
                a.late.isZero() ? 0 : v.div(a.late).times(100).toNumber();
              return (
                <div key={a.currency}>
                  <div className="flex h-2 overflow-hidden rounded-full bg-muted">
                    <div className="bg-warning/50" style={{ width: `${share(a.d30)}%` }} />
                    <div className="bg-warning" style={{ width: `${share(a.d60)}%` }} />
                    <div className="bg-destructive" style={{ width: `${share(a.d90)}%` }} />
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground tabular-nums">
                    {fill(o.late, { amount: money(a.late, a.currency) })}
                    {a.d90.greaterThan(0) && (
                      <span className="text-destructive">
                        {" · "}
                        {fill(o.lateOver60, { amount: money(a.d90, a.currency) })}
                      </span>
                    )}
                  </p>
                </div>
              );
            })}
          </div>
        )}

        <p className="border-t pt-3 text-sm text-muted-foreground">
          {lastPayment
            ? fill(isVendorOnly ? o.lastPaid : o.lastPayment, {
                amount: moneyText(lastPayment.amount, lastPayment.currency, ctx, lastPayment.main),
                when: ago(lastPayment.date, now, o.ago, locale),
              })
            : o.noPayments}
        </p>
      </div>
    </SectionCard>
  );
}

// --- Unpaid invoices -------------------------------------------------------------

/** Rows shown on the Overview; the Invoices tab has the rest. */
const UNPAID_ON_OVERVIEW = 5;

export function UnpaidCard({
  title,
  rows,
  hrefFor,
  viewAllHref,
  graceDays,
  now,
  ctx,
  calendar,
  t,
}: {
  title: string;
  rows: OpenInvoiceRow[];
  hrefFor: (id: string) => string;
  viewAllHref: string;
  graceDays: number;
  now: Date;
  ctx: MoneyContext;
  calendar: Calendar;
  t: T["overview"];
}) {
  const { locale } = ctx;
  const count = (n: number) => formatNumber(n, locale, { maximumFractionDigits: 0 });
  const shown = rows.slice(0, UNPAID_ON_OVERVIEW);
  return (
    <SectionCard
      title={
        <span>
          {title}
          {rows.length > 0 && (
            <span className="ms-2 text-base font-normal text-muted-foreground">({count(rows.length)})</span>
          )}
        </span>
      }
      actions={
        rows.length > UNPAID_ON_OVERVIEW && (
          <Link href={viewAllHref} className="text-sm text-muted-foreground hover:text-foreground">
            {t.viewAll}
          </Link>
        )
      }
    >
      {rows.length === 0 ? (
        <p className="text-muted-foreground">{t.noneUnpaid}</p>
      ) : (
        <ul className="divide-y">
          {shown.map((inv) => {
            const state = dueState(inv.dueDate, graceDays, now);
            const due =
              state.kind === "late"
                ? fill(t.daysLate, { n: count(state.days) })
                : state.kind === "due"
                  ? state.days === 0
                    ? t.dueToday
                    : fill(t.dueIn, { n: count(state.days) })
                  : t.noDueDate;
            const severe = state.kind === "late" && state.days >= 60;
            return (
              <li key={inv.id}>
                <Link
                  href={hrefFor(inv.id)}
                  className="-mx-2 flex items-center gap-4 rounded-md px-2 py-2.5 hover:bg-muted/60"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-mono text-sm">{inv.label}</div>
                    <div className="text-sm text-muted-foreground">
                      {formatDate(inv.date, { locale, calendar })}
                    </div>
                  </div>
                  <div className="text-end">
                    <MoneyPair
                      amount={inv.remaining}
                      currency={inv.currency}
                      main={inv.remainingMain}
                      ctx={ctx}
                      className={cn("font-semibold", severe && "text-destructive")}
                    />
                    <div
                      className={cn(
                        "text-sm",
                        state.kind === "late"
                          ? severe
                            ? "text-destructive"
                            : "text-warning"
                          : "text-muted-foreground",
                      )}
                    >
                      {due}
                    </div>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}

// --- History ---------------------------------------------------------------------

export function HistoryCard({
  history,
  lastInvoiceDate,
  direction,
  toggle,
  reportHref,
  now,
  locale,
  t,
}: {
  history: PartyHistory;
  lastInvoiceDate: Date | null;
  direction: "sale" | "purchase";
  /** Sales/Purchases links, for a party that is both. */
  toggle?: React.ReactNode;
  reportHref: string;
  now: Date;
  locale: Locale;
  t: T["overview"];
}) {
  const money = (v: number | null) => formatMoney(v, history.currency, locale);
  const stats = [
    { label: t.thisYear, value: money(history.thisYear) },
    {
      label: t.lastInvoice,
      value: lastInvoiceDate ? ago(lastInvoiceDate, now, t.ago, locale) : t.never,
    },
    {
      label: t.averageInvoice,
      value: history.averageDocument === null ? "—" : money(history.averageDocument),
    },
  ];
  return (
    <SectionCard
      title={direction === "sale" ? t.salesHistory : t.purchaseHistory}
      actions={
        <span className="flex items-center gap-3">
          {toggle}
          <Link href={reportHref} className="text-sm text-muted-foreground hover:text-foreground">
            {t.viewAll}
          </Link>
        </span>
      }
    >
      <div className="grid gap-6 md:grid-cols-[1fr_12rem]">
        {history.trend.some((p) => p.revenue !== 0) ? (
          <TrendChart
            points={history.trend.map((p) => ({ ...p, label: monthName(p.month, locale, "short") }))}
            labels={{
              revenue: direction === "sale" ? t.sales : t.purchases,
              margin: "",
              soFar: "",
            }}
            showMargin={false}
            rtl={locale === "ar"}
            locale={locale}
          />
        ) : (
          <p className="py-8 text-center text-muted-foreground">{t.noHistory}</p>
        )}
        <dl className="grid grid-cols-3 gap-4 md:grid-cols-1">
          {stats.map((s) => (
            <div key={s.label}>
              <dt className="text-sm text-muted-foreground">{s.label}</dt>
              <dd className="text-lg font-semibold tabular-nums">{s.value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </SectionCard>
  );
}

// --- Recent ----------------------------------------------------------------------

export type RecentItem = {
  id: string;
  kind: keyof T["overview"]["recentKinds"];
  ref: string;
  href: string | null;
  /** Money in (to us) or out — the arrow. Null for an order, which moved nothing. */
  flow: "in" | "out" | null;
  amount: string | null;
  /** What it was worth in the main currency on its day; null when unknown. */
  main: string | null;
  currency: string;
  date: Date;
  status?: { tone: StatusTone; label: string; strike?: boolean };
};

export function RecentCard({
  items,
  ctx,
  calendar,
  t,
}: {
  items: RecentItem[];
  ctx: MoneyContext;
  calendar: Calendar;
  t: T["overview"];
}) {
  const { locale } = ctx;
  return (
    <SectionCard title={t.recent}>
      {items.length === 0 ? (
        <p className="text-muted-foreground">{t.noRecent}</p>
      ) : (
        <ul className="divide-y">
          {items.map((item) => {
            const Icon = item.flow === "in" ? ArrowDownLeft : ArrowUpRight;
            const row = (
              <>
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted">
                  {item.flow ? (
                    <Icon
                      className={cn(
                        "size-4",
                        item.flow === "in" ? "text-success" : "text-muted-foreground",
                      )}
                    />
                  ) : (
                    <span className="size-1.5 rounded-full bg-muted-foreground" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate">
                    <span className="font-medium">{t.recentKinds[item.kind]}</span>
                    <span className="ms-2 font-mono text-sm text-muted-foreground">{item.ref}</span>
                  </div>
                  <div className="text-sm text-muted-foreground">
                    {formatDate(item.date, { locale, calendar })}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  {item.amount && (
                    <MoneyPair
                      amount={item.amount}
                      currency={item.currency}
                      main={item.main}
                      ctx={ctx}
                      className="items-end font-semibold"
                    />
                  )}
                  {item.status && <StatusBadge {...item.status} />}
                </div>
              </>
            );
            return (
              <li key={`${item.kind}-${item.id}`}>
                {item.href ? (
                  <Link
                    href={item.href}
                    className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-muted/60"
                  >
                    {row}
                  </Link>
                ) : (
                  <div className="flex items-center gap-3 py-2.5">{row}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}

// --- Sidebar ---------------------------------------------------------------------

type ContactRecord = {
  kind: "COMPANY" | "INDIVIDUAL";
  code: string;
  currency: string | null;
  email: string | null;
  phone: string | null;
  mobile: string | null;
  website: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  notePublic: string | null;
  notePrivate: string | null;
};

/** A phone number as a dialable `tel:` target — digits and a leading +. */
export const telHref = (n: string) => `tel:${n.replace(/[^\d+]/g, "")}`;
/** wa.me wants the international number with no + and no punctuation. */
export const whatsappHref = (n: string) => `https://wa.me/${n.replace(/\D/g, "")}`;

export function ContactCard({
  record,
  locale,
  t,
}: {
  record: ContactRecord;
  locale: Locale;
  t: T;
}) {
  const o = t.overview;
  // The address as one block, the way it is written on an envelope — not six
  // labelled fields, most of them dashes.
  const address = [
    record.addressLine1,
    record.addressLine2,
    [record.city, record.state, record.postalCode].filter(Boolean).join(", "),
    record.country ? countryName(record.country, locale) : null,
  ].filter((line): line is string => Boolean(line));

  const lines: { icon: typeof Phone; content: React.ReactNode }[] = [];
  if (record.phone)
    lines.push({
      icon: Phone,
      content: (
        <a href={telHref(record.phone)} className="hover:underline" dir="ltr">
          {record.phone}
        </a>
      ),
    });
  if (record.mobile)
    lines.push({
      icon: Smartphone,
      content: (
        <span className="flex flex-wrap items-center gap-x-3">
          <a href={telHref(record.mobile)} className="hover:underline" dir="ltr">
            {record.mobile}
          </a>
          <a
            href={whatsappHref(record.mobile)}
            target="_blank"
            rel="noreferrer"
            className="text-sm text-success hover:underline"
          >
            {o.whatsapp}
          </a>
        </span>
      ),
    });
  if (record.email)
    lines.push({
      icon: Mail,
      content: (
        <a href={`mailto:${record.email}`} className="break-all hover:underline">
          {record.email}
        </a>
      ),
    });
  if (record.website)
    lines.push({
      icon: Globe,
      content: (
        <a href={record.website} target="_blank" rel="noreferrer" className="break-all hover:underline">
          {record.website.replace(/^https?:\/\//, "")}
        </a>
      ),
    });
  if (address.length > 0)
    lines.push({
      icon: MapPin,
      content: (
        <address className="not-italic">
          {address.map((line) => (
            <div key={line}>
              <bdi>{line}</bdi>
            </div>
          ))}
        </address>
      ),
    });

  const details = [
    { label: t.fields.kind, value: record.kind === "COMPANY" ? t.kind.company : t.kind.individual },
    { label: t.fields.code, value: <span className="font-mono">{record.code}</span> },
    { label: t.fields.currency, value: record.currency ?? "—" },
  ];

  return (
    <>
      <SectionCard title={o.contact}>
        {lines.length === 0 ? (
          <p className="text-muted-foreground">{o.noContact}</p>
        ) : (
          <ul className="space-y-3">
            {lines.map((line, i) => {
              const Icon = line.icon;
              return (
                <li key={i} className="flex gap-3">
                  <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">{line.content}</div>
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>

      <SectionCard title={o.details}>
        <dl className="space-y-2">
          {details.map((d) => (
            <div key={d.label} className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{d.label}</dt>
              <dd>{d.value}</dd>
            </div>
          ))}
        </dl>
      </SectionCard>

      {(record.notePublic || record.notePrivate) && (
        <SectionCard title={t.sections.notes}>
          <div className="space-y-3">
            {record.notePublic && <p className="whitespace-pre-line">{record.notePublic}</p>}
            {/* Marked, not merely labelled: this is the note somebody must not
                read out to the customer on the phone. */}
            {record.notePrivate && (
              <div className="rounded-md border border-warning/40 bg-warning/10 p-3">
                <p className="mb-1 flex items-center gap-1.5 text-sm font-medium text-warning">
                  <Lock className="size-3.5" />
                  {o.privateNote}
                </p>
                <p className="whitespace-pre-line">{record.notePrivate}</p>
              </div>
            )}
          </div>
        </SectionCard>
      )}
    </>
  );
}
