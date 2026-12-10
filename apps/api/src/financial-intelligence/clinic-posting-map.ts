/**
 * ADR-113 — Clinic posting map (management accounting only; no statutory or tax treatment).
 *
 * A pure mapping from Clinic's own money records to journal entries. It is not a ledger and stores nothing: the journal is computed from the
 * records each time. Amounts are integer minor units, one currency per entry, as charged (any tax included in the charge is not separated).
 * A record the approved rules do not cover is reported as an exception and posts nothing.
 */
export type Account =
  | "CASH"
  | "BANK"
  | "PATIENT_RECEIVABLE"
  | "PAYER_RECEIVABLE"
  | "SERVICE_REVENUE"
  | "CUSTOMER_DEPOSITS"
  | "UNALLOCATED_RECEIPTS"
  | "REFUNDS_AND_RETURNS"
  | "REFUNDS_PAYABLE";

export type EntryEvent = "SERVICE_DELIVERY" | "DEPOSIT_BEFORE_DELIVERY" | "DEPOSIT_APPLIED" | "DEPOSIT_RETURNED" | "COLLECTION" | "REMITTANCE_SETTLEMENT" | "REFUND_APPROVED" | "REFUND_PAID" | "REVERSAL";

export type Line = { account: Account; debitMinor: number; creditMinor: number };
export type Entry = { key: string; event: EntryEvent; at: Date; currency: string; source: { type: string; id: string }; reverses?: string; lines: Line[] };
export type ExceptionRow = { code: string; sourceType: string; sourceId: string; currency: string; amountMinor: number; at: Date };

export type PostingInput = {
  /** One per invoice. `closedAt` is when the visit was closed (the encounter was finalised); null while it is not. */
  invoices: { id: string; currency: string; totalMinor: number; hasPayer: boolean; claimedMinor: number | null; encounterId: string | null; appointmentId: string | null; closedAt: Date | null; issuedAt: Date }[];
  payments: { id: string; invoiceId: string | null; currency: string; at: Date; allocations: { id: string; method: string; amountMinor: number }[] }[];
  deposits: { id: string; appointmentId: string | null; paymentId: string | null; currency: string; amountMinor: number; method: string; status: string; paidAt: Date | null; releasedAt: Date | null }[];
  settlements: { id: string; invoiceId: string; currency: string; amountMinor: number; kind: string; reversesId: string | null; at: Date }[];
  refunds: { id: string; currency: string; amountMinor: number; method: string; status: string; requestedBy: string; approvedBy: string | null; at: Date }[];
};

const money = (method: string): Account => (method === "CASH" ? "CASH" : "BANK");
const dr = (account: Account, amount: number): Line => ({ account, debitMinor: amount, creditMinor: 0 });
const cr = (account: Account, amount: number): Line => ({ account, debitMinor: 0, creditMinor: amount });

/** What the journal opened with a payer for one invoice, and what is still open after settlements and reversals. */
export type PayerReceivable = { invoiceId: string; currency: string; openedMinor: number; stillOpenMinor: number };

export function buildClinicJournal(input: PostingInput): { entries: Entry[]; exceptions: ExceptionRow[]; payerReceivables: PayerReceivable[] } {
  const entries: Entry[] = [];
  const exceptions: ExceptionRow[] = [];
  const open = new Map<string, { patient: number; payer: number }>();
  /** Money held as a deposit liability, per visit (appointment or encounter) and currency. */
  const held = new Map<string, { id: string; amount: number }[]>();
  const post = (e: Omit<Entry, "lines">, lines: Line[]) => {
    const kept = lines.filter((l) => l.debitMinor || l.creditMinor);
    if (kept.length) entries.push({ ...e, lines: kept });
  };
  const flag = (code: string, sourceType: string, sourceId: string, currency: string, amountMinor: number, at: Date) => exceptions.push({ code, sourceType, sourceId, currency, amountMinor, at });
  const hold = (key: string, id: string, amount: number) => held.set(key, [...(held.get(key) ?? []), { id, amount }]);
  const byInvoice = new Map(input.invoices.map((i) => [i.id, i]));
  const visitKey = (i: PostingInput["invoices"][number]) => `${i.appointmentId ?? i.encounterId ?? i.id}|${i.currency}`;

  type Step = { at: Date; order: number; run: () => void };
  const steps: Step[] = [];

  for (const i of input.invoices) {
    if (i.totalMinor <= 0) continue;
    if (!i.encounterId) flag("INVOICE_NOT_LINKED_TO_A_VISIT", "invoice", i.id, i.currency, i.totalMinor, i.issuedAt);
    else if (!i.closedAt) flag("VISIT_NOT_CLOSED", "invoice", i.id, i.currency, i.totalMinor, i.issuedAt);
    else if (i.hasPayer && i.claimedMinor === null) flag("PAYER_SPLIT_UNKNOWN", "invoice", i.id, i.currency, i.totalMinor, i.closedAt);
    else if ((i.claimedMinor ?? 0) > i.totalMinor) flag("CLAIMED_MORE_THAN_INVOICED", "invoice", i.id, i.currency, i.claimedMinor! - i.totalMinor, i.closedAt);
    else {
      const closedAt = i.closedAt;
      steps.push({
        at: closedAt,
        order: 1,
        run: () => {
          const payer = i.claimedMinor ?? 0;
          const state = { patient: i.totalMinor - payer, payer };
          open.set(i.id, state);
          const source = { type: "invoice", id: i.id };
          post({ key: `delivery:invoice:${i.id}`, event: "SERVICE_DELIVERY", at: closedAt, currency: i.currency, source }, [dr("PATIENT_RECEIVABLE", state.patient), dr("PAYER_RECEIVABLE", state.payer), cr("SERVICE_REVENUE", i.totalMinor)]);
          // Deposits taken for this visit are applied now, up to what the patient owes.
          for (const d of held.get(visitKey(i)) ?? []) {
            const used = Math.min(d.amount, state.patient);
            if (used <= 0) continue;
            d.amount -= used;
            state.patient -= used;
            post({ key: `deposit-applied:${d.id}:${i.id}`, event: "DEPOSIT_APPLIED", at: closedAt, currency: i.currency, source }, [dr("CUSTOMER_DEPOSITS", used), cr("PATIENT_RECEIVABLE", used)]);
          }
        },
      });
    }
  }

  const depositPayments = new Set(input.deposits.map((d) => d.paymentId).filter(Boolean));
  for (const p of input.payments) {
    if (depositPayments.has(p.id)) continue; // posted from the deposit
    const invoice = p.invoiceId ? byInvoice.get(p.invoiceId) : undefined;
    for (const a of p.allocations) {
      const source = { type: "payment_allocation", id: a.id };
      if (a.amountMinor <= 0) continue;
      if (invoice && invoice.currency !== p.currency) {
        flag("CURRENCY_DIFFERS_FROM_INVOICE", source.type, a.id, p.currency, a.amountMinor, p.at);
        continue;
      }
      steps.push({
        at: p.at,
        order: 2,
        run: () => {
          const state = invoice ? open.get(invoice.id) : undefined;
          const base = { key: `collection:${a.id}`, at: p.at, currency: p.currency, source };
          if (state) {
            const settled = Math.min(a.amountMinor, state.patient);
            state.patient -= settled;
            post({ ...base, event: "COLLECTION" }, [dr(money(a.method), a.amountMinor), cr("PATIENT_RECEIVABLE", settled), cr("UNALLOCATED_RECEIPTS", a.amountMinor - settled)]);
          } else if (invoice) {
            hold(visitKey(invoice), a.id, a.amountMinor);
            post({ ...base, event: "DEPOSIT_BEFORE_DELIVERY" }, [dr(money(a.method), a.amountMinor), cr("CUSTOMER_DEPOSITS", a.amountMinor)]);
          } else {
            post({ ...base, event: "COLLECTION" }, [dr(money(a.method), a.amountMinor), cr("UNALLOCATED_RECEIPTS", a.amountMinor)]);
          }
        },
      });
    }
  }

  for (const d of input.deposits) {
    if (!d.paidAt || d.amountMinor <= 0) continue; // never paid: no money moved
    const source = { type: "deposit", id: d.id };
    const paidAt = d.paidAt;
    const base = { currency: d.currency, source };
    steps.push({
      at: paidAt,
      order: 0,
      run: () => {
        post({ ...base, key: `deposit:${d.id}`, event: "DEPOSIT_BEFORE_DELIVERY", at: paidAt }, [dr(money(d.method), d.amountMinor), cr("CUSTOMER_DEPOSITS", d.amountMinor)]);
        if (d.appointmentId && d.status !== "RELEASED" && d.status !== "FORFEITED") hold(`${d.appointmentId}|${d.currency}`, d.id, d.amountMinor);
      },
    });
    if (d.status === "RELEASED" && d.releasedAt) {
      const at = d.releasedAt;
      steps.push({ at, order: 3, run: () => post({ ...base, key: `deposit-returned:${d.id}`, event: "DEPOSIT_RETURNED", at }, [dr("CUSTOMER_DEPOSITS", d.amountMinor), cr(money(d.method), d.amountMinor)]) });
    }
    if (d.status === "FORFEITED") flag("FORFEITED_DEPOSIT_HAS_NO_APPROVED_TREATMENT", "deposit", d.id, d.currency, d.amountMinor, d.releasedAt ?? paidAt);
  }

  const settled = new Map<string, Entry>();
  for (const s of input.settlements) {
    const source = { type: "claim_settlement", id: s.id };
    steps.push({
      at: s.at,
      order: s.kind === "REVERSAL" ? 4 : 2,
      run: () => {
        const state = open.get(s.invoiceId);
        if (s.kind === "REVERSAL") {
          const original = s.reversesId ? settled.get(s.reversesId) : undefined;
          if (!original) return void flag("REVERSAL_WITHOUT_ITS_ORIGINAL", source.type, s.id, s.currency, -s.amountMinor, s.at);
          const back = original.lines.find((l) => l.account === "PAYER_RECEIVABLE")?.creditMinor ?? 0;
          if (state) state.payer += back;
          post({ key: `reversal:${s.id}`, event: "REVERSAL", at: s.at, currency: s.currency, source, reverses: original.key }, original.lines.map((l) => ({ account: l.account, debitMinor: l.creditMinor, creditMinor: l.debitMinor })));
          return;
        }
        const taken = Math.min(s.amountMinor, state?.payer ?? 0);
        if (state) state.payer -= taken;
        post({ key: `settlement:${s.id}`, event: "REMITTANCE_SETTLEMENT", at: s.at, currency: s.currency, source }, [dr("BANK", s.amountMinor), cr("PAYER_RECEIVABLE", taken), cr("UNALLOCATED_RECEIPTS", s.amountMinor - taken)]);
        const entry = entries.at(-1);
        if (entry?.key === `settlement:${s.id}`) settled.set(s.id, entry);
      },
    });
  }

  for (const r of input.refunds) {
    if (r.status !== "COMPLETED" || r.amountMinor <= 0) continue;
    if (!r.approvedBy || r.approvedBy === r.requestedBy) {
      flag("REFUND_WITHOUT_A_SECOND_APPROVER", "refund", r.id, r.currency, r.amountMinor, r.at);
      continue;
    }
    const source = { type: "refund", id: r.id };
    steps.push({
      at: r.at,
      order: 3,
      run: () => {
        post({ key: `refund-approved:${r.id}`, event: "REFUND_APPROVED", at: r.at, currency: r.currency, source }, [dr("REFUNDS_AND_RETURNS", r.amountMinor), cr("REFUNDS_PAYABLE", r.amountMinor)]);
        post({ key: `refund-paid:${r.id}`, event: "REFUND_PAID", at: r.at, currency: r.currency, source }, [dr("REFUNDS_PAYABLE", r.amountMinor), cr(money(r.method), r.amountMinor)]);
      },
    });
  }

  steps.sort((a, b) => a.at.getTime() - b.at.getTime() || a.order - b.order);
  for (const s of steps) s.run();
  const payerReceivables = input.invoices.flatMap((i) => {
    const state = open.get(i.id);
    return state && i.claimedMinor ? [{ invoiceId: i.id, currency: i.currency, openedMinor: i.claimedMinor, stillOpenMinor: state.payer }] : [];
  });
  return { entries, exceptions, payerReceivables };
}

/** Net debit balance per currency and account (credits are negative). */
export function balances(entries: Entry[]): Record<string, Partial<Record<Account, number>>> {
  const out: Record<string, Partial<Record<Account, number>>> = {};
  for (const e of entries) {
    const row = (out[e.currency] ??= {});
    for (const l of e.lines) row[l.account] = (row[l.account] ?? 0) + l.debitMinor - l.creditMinor;
  }
  return out;
}
