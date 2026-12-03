import "server-only";
import { and, asc, count, desc, eq, inArray, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import type { AccountCreateValues, AccountUpdateValues } from "../account-input";
import { sanitizePublicFields } from "../account-input";
import { economics, type Economics } from "../calc/economics";
import { closeTime, summarize, type Summary } from "../calc/metrics";
import { evaluatePhase, parseRules, type PhaseEvaluation, type PhaseRules, type Snapshot } from "../calc/rules";
import type { AccountStatus, AssetClass, PhaseKind, PhaseStatus, TransactionKind, Visibility } from "../constants";
import { PUBLIC_ACCOUNT_FIELDS } from "../constants";
import { JournalError, loadMetricOptions, toDateKey, uniqueSlug } from "./common";
import { loadTradeFacts, type JournalTradeFact } from "./facts";

/**
 * Trading accounts and their phases: the "my challenges and funded
 * accounts" half of the journal. Everything here keeps its own history —
 * passing or failing a phase never rewrites a previous one, and a phase's
 * rules are a private snapshot, independent of whatever template (if any)
 * it was copied from.
 */

export type AccountRow = {
  id: string;
  slug: string;
  firmId: string | null;
  firmName: string | null;
  nickname: string;
  assetClass: AssetClass;
  marketType: string | null;
  accountKind: string;
  challengeType: string;
  platform: string;
  accountSize: number | null;
  currency: string;
  purchaseDate: string | null;
  purchaseFee: number | null;
  purchaseCurrency: string | null;
  status: AccountStatus;
  startingBalance: number;
  recordedBalance: number | null;
  recordedEquity: number | null;
  recordedAt: string | null;
  externalRef: string;
  notes: string;
  publicNotes: string;
  visibility: Visibility;
  publicFields: Record<string, boolean>;
  timezone: string;
  dailyResetTime: string;
  warningThresholdPct: number;
  createdAt: string;
  updatedAt: string;
};

export type PhaseRow = {
  id: string;
  accountId: string;
  position: number;
  name: string;
  kind: PhaseKind;
  status: PhaseStatus;
  startedOn: string | null;
  endedOn: string | null;
  startingBalance: number;
  endingBalance: number | null;
  rules: PhaseRules;
  rulesSource: string;
  notes: string;
  createdAt: string;
};

export type SnapshotRow = {
  id: string;
  accountId: string;
  phaseId: string | null;
  takenAt: string;
  balance: number | null;
  equity: number | null;
  source: string;
  note: string;
};

function accountSelection() {
  return {
    id: schema.tjAccounts.id,
    slug: schema.tjAccounts.slug,
    firmId: schema.tjAccounts.firmId,
    firmName: schema.tjPropFirms.name,
    nickname: schema.tjAccounts.nickname,
    assetClass: schema.tjAccounts.assetClass,
    marketType: schema.tjAccounts.marketType,
    accountKind: schema.tjAccounts.accountKind,
    challengeType: schema.tjAccounts.challengeType,
    platform: schema.tjAccounts.platform,
    accountSize: schema.tjAccounts.accountSize,
    currency: schema.tjAccounts.currency,
    purchaseDate: schema.tjAccounts.purchaseDate,
    purchaseFee: schema.tjAccounts.purchaseFee,
    purchaseCurrency: schema.tjAccounts.purchaseCurrency,
    status: schema.tjAccounts.status,
    startingBalance: schema.tjAccounts.startingBalance,
    recordedBalance: schema.tjAccounts.recordedBalance,
    recordedEquity: schema.tjAccounts.recordedEquity,
    recordedAt: schema.tjAccounts.recordedAt,
    externalRef: schema.tjAccounts.externalRef,
    notes: schema.tjAccounts.notes,
    publicNotes: schema.tjAccounts.publicNotes,
    visibility: schema.tjAccounts.visibility,
    publicFields: schema.tjAccounts.publicFields,
    timezone: schema.tjAccounts.timezone,
    dailyResetTime: schema.tjAccounts.dailyResetTime,
    warningThresholdPct: schema.tjAccounts.warningThresholdPct,
    createdAt: schema.tjAccounts.createdAt,
    updatedAt: schema.tjAccounts.updatedAt,
  };
}

function toAccountRow(row: {
  id: string;
  slug: string;
  firmId: string | null;
  firmName: string | null;
  nickname: string;
  assetClass: string;
  marketType: string | null;
  accountKind: string;
  challengeType: string;
  platform: string;
  accountSize: number | null;
  currency: string;
  purchaseDate: string | null;
  purchaseFee: number | null;
  purchaseCurrency: string | null;
  status: string;
  startingBalance: number;
  recordedBalance: number | null;
  recordedEquity: number | null;
  recordedAt: Date | null;
  externalRef: string;
  notes: string;
  publicNotes: string;
  visibility: string;
  publicFields: Record<string, boolean>;
  timezone: string;
  dailyResetTime: string;
  warningThresholdPct: number;
  createdAt: Date;
  updatedAt: Date;
}): AccountRow {
  return {
    ...row,
    assetClass: row.assetClass as AssetClass,
    status: row.status as AccountStatus,
    visibility: row.visibility as Visibility,
    recordedAt: row.recordedAt ? row.recordedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toPhaseRow(row: {
  id: string;
  accountId: string;
  position: number;
  name: string;
  kind: string;
  status: string;
  startedOn: string | null;
  endedOn: string | null;
  startingBalance: number;
  endingBalance: number | null;
  rules: unknown;
  rulesSource: string;
  notes: string;
  createdAt: Date;
}): PhaseRow {
  return {
    ...row,
    kind: row.kind as PhaseKind,
    status: row.status as PhaseStatus,
    rules: parseRules(row.rules),
    createdAt: row.createdAt.toISOString(),
  };
}

/* --------------------------------- Lists --------------------------------- */

/** Minimal rows for selects (transaction form, phase filters…). */
export async function listAccountsBasic(): Promise<{ id: string; nickname: string; firmId: string | null; currency: string }[]> {
  return db()
    .select({ id: schema.tjAccounts.id, nickname: schema.tjAccounts.nickname, firmId: schema.tjAccounts.firmId, currency: schema.tjAccounts.currency })
    .from(schema.tjAccounts)
    .orderBy(asc(schema.tjAccounts.nickname));
}

/** An account's own phases, for the transaction form's phase select. */
export async function listPhasesForAccount(accountId: string): Promise<{ id: string; name: string; position: number }[]> {
  return db()
    .select({ id: schema.tjAccountPhases.id, name: schema.tjAccountPhases.name, position: schema.tjAccountPhases.position })
    .from(schema.tjAccountPhases)
    .where(eq(schema.tjAccountPhases.accountId, accountId))
    .orderBy(asc(schema.tjAccountPhases.position));
}

export type AccountFilter = { assetClass?: AssetClass; status?: AccountStatus; firmId?: string };

export type AccountListRow = AccountRow & { currentPhaseName: string | null; currentPhaseStatus: PhaseStatus | null } & Pick<
    Summary,
    "trades" | "winRate" | "profitFactor" | "net"
  >;

export async function listAccountsWithStats(filter: AccountFilter = {}): Promise<AccountListRow[]> {
  const where: SQL[] = [];
  if (filter.assetClass) where.push(eq(schema.tjAccounts.assetClass, filter.assetClass));
  if (filter.status) where.push(eq(schema.tjAccounts.status, filter.status));
  if (filter.firmId) where.push(eq(schema.tjAccounts.firmId, filter.firmId));
  const rows = await db()
    .select(accountSelection())
    .from(schema.tjAccounts)
    .leftJoin(schema.tjPropFirms, eq(schema.tjPropFirms.id, schema.tjAccounts.firmId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(asc(schema.tjAccounts.nickname));
  const accounts = rows.map(toAccountRow);
  if (!accounts.length) return [];
  const ids = accounts.map((a) => a.id);

  const [activePhases, trades, metricOptions] = await Promise.all([
    db()
      .select({ accountId: schema.tjAccountPhases.accountId, name: schema.tjAccountPhases.name, status: schema.tjAccountPhases.status })
      .from(schema.tjAccountPhases)
      .where(and(inArray(schema.tjAccountPhases.accountId, ids), eq(schema.tjAccountPhases.status, "active"))),
    loadTradeFacts({ accountIds: ids }),
    loadMetricOptions(),
  ]);
  const phaseByAccount = new Map(activePhases.map((p) => [p.accountId, p]));
  const tradesByAccount = new Map<string, JournalTradeFact[]>();
  for (const t of trades) tradesByAccount.set(t.accountId, [...(tradesByAccount.get(t.accountId) ?? []), t]);

  return accounts.map((a) => {
    const summary = summarize(tradesByAccount.get(a.id) ?? [], metricOptions);
    const phase = phaseByAccount.get(a.id);
    return {
      ...a,
      currentPhaseName: phase?.name ?? null,
      currentPhaseStatus: (phase?.status as PhaseStatus | undefined) ?? null,
      trades: summary.trades,
      winRate: summary.winRate,
      profitFactor: summary.profitFactor,
      net: summary.net,
    };
  });
}

/* ------------------------------- Detail ----------------------------------- */

export type AccountDetail = {
  account: AccountRow;
  phases: (PhaseRow & { summary: Summary })[];
  currentPhase: (PhaseRow & { summary: Summary }) | null;
  currentPhaseEvaluation: PhaseEvaluation | null;
  accountSummary: Summary;
  snapshots: SnapshotRow[];
  trades: JournalTradeFact[];
  economics: Economics[];
  tradeCount: number;
};

export async function getAccountDetail(id: string): Promise<AccountDetail | null> {
  const [accountRow] = await db()
    .select(accountSelection())
    .from(schema.tjAccounts)
    .leftJoin(schema.tjPropFirms, eq(schema.tjPropFirms.id, schema.tjAccounts.firmId))
    .where(eq(schema.tjAccounts.id, id))
    .limit(1);
  if (!accountRow) return null;
  const account = toAccountRow(accountRow);

  const [phaseRows, snapshotRows, allTrades, txns, metricOptions] = await Promise.all([
    db().select().from(schema.tjAccountPhases).where(eq(schema.tjAccountPhases.accountId, id)).orderBy(asc(schema.tjAccountPhases.position)),
    db().select().from(schema.tjAccountSnapshots).where(eq(schema.tjAccountSnapshots.accountId, id)).orderBy(desc(schema.tjAccountSnapshots.takenAt)),
    loadTradeFacts({ accountIds: [id] }),
    db().select().from(schema.tjTransactions).where(eq(schema.tjTransactions.accountId, id)),
    loadMetricOptions(),
  ]);

  const phases = phaseRows.map(toPhaseRow).map((phase) => ({
    ...phase,
    summary: summarize(allTrades.filter((t) => t.phaseId === phase.id), metricOptions),
  }));
  const currentPhase = phases.find((p) => p.status === "active") ?? null;
  const snapshots: SnapshotRow[] = snapshotRows.map((s) => ({
    id: s.id,
    accountId: s.accountId,
    phaseId: s.phaseId,
    takenAt: s.takenAt.toISOString(),
    balance: s.balance,
    equity: s.equity,
    source: s.source,
    note: s.note,
  }));

  let currentPhaseEvaluation: PhaseEvaluation | null = null;
  if (currentPhase) {
    const phaseSnapshots: Snapshot[] = snapshots
      .filter((s) => !s.phaseId || s.phaseId === currentPhase.id)
      .map((s) => ({ takenAt: new Date(s.takenAt), balance: s.balance, equity: s.equity }));
    currentPhaseEvaluation = evaluatePhase({
      rules: currentPhase.rules,
      startingBalance: currentPhase.startingBalance,
      trades: allTrades.filter((t) => t.phaseId === currentPhase.id),
      snapshots: phaseSnapshots,
      timeZone: account.timezone,
      resetTime: account.dailyResetTime,
      warningPct: account.warningThresholdPct,
    });
  }

  return {
    account,
    phases,
    currentPhase,
    currentPhaseEvaluation,
    accountSummary: summarize(allTrades, metricOptions),
    snapshots,
    trades: [...allTrades].sort((a, b) => closeTime(b) - closeTime(a)).slice(0, 25),
    economics: economics(txns.map((t) => ({ kind: t.kind as TransactionKind, amount: t.amount, currency: t.currency }))),
    tradeCount: allTrades.length,
  };
}

/* -------------------------------- Mutations -------------------------------- */

type AccountWriteValues = {
  firmId: string | null;
  nickname: string;
  assetClass: AssetClass;
  marketType: string | null;
  accountKind: string;
  challengeType: string;
  platform: string;
  accountSize: number | null;
  currency: string;
  purchaseDate: string | null;
  purchaseFee: number | null;
  purchaseCurrency: string | null;
  status: AccountStatus;
  startingBalance: number;
  recordedBalance: number | null;
  recordedEquity: number | null;
  externalRef: string;
  notes: string;
  publicNotes: string;
  visibility: Visibility;
  publicFields: Record<string, boolean>;
  timezone: string;
  dailyResetTime: string;
  warningThresholdPct: number;
};

function writeValues(input: AccountCreateValues | AccountUpdateValues): AccountWriteValues {
  return {
    firmId: input.firmId,
    nickname: input.nickname,
    assetClass: input.assetClass,
    marketType: input.assetClass === "crypto" ? input.marketType : null,
    accountKind: input.accountKind,
    challengeType: input.challengeType,
    platform: input.platform,
    accountSize: input.accountSize,
    currency: input.currency,
    purchaseDate: input.purchaseDate,
    purchaseFee: input.purchaseFee,
    purchaseCurrency: input.purchaseCurrency,
    status: input.status,
    startingBalance: input.startingBalance,
    recordedBalance: input.recordedBalance,
    recordedEquity: input.recordedEquity,
    externalRef: input.externalRef,
    notes: input.notes,
    publicNotes: input.publicNotes,
    visibility: input.visibility,
    publicFields: sanitizePublicFields(input.publicFields, PUBLIC_ACCOUNT_FIELDS),
    timezone: input.timezone,
    dailyResetTime: input.dailyResetTime,
    warningThresholdPct: input.warningThresholdPct,
  };
}

export async function createAccountWithPhases(input: AccountCreateValues): Promise<{ id: string; slug: string }> {
  const values = writeValues(input);
  const templateIds = [...new Set(input.phases.map((p) => p.ruleTemplateId).filter((v): v is string => !!v))];
  const templateNames = templateIds.length
    ? await db()
        .select({ id: schema.tjRuleTemplates.id, name: schema.tjRuleTemplates.name })
        .from(schema.tjRuleTemplates)
        .where(inArray(schema.tjRuleTemplates.id, templateIds))
    : [];
  const nameById = new Map(templateNames.map((t) => [t.id, t.name]));

  return db().transaction(async (tx) => {
    const slug = await uniqueSlug(
      input.nickname,
      async (candidate) => {
        const [row] = await tx.select({ id: schema.tjAccounts.id }).from(schema.tjAccounts).where(eq(schema.tjAccounts.slug, candidate)).limit(1);
        return !!row;
      },
      "account",
    );
    const startedOn = input.purchaseDate ?? toDateKey(new Date());
    const [account] = await tx
      .insert(schema.tjAccounts)
      .values({
        ...values,
        slug,
        recordedAt: values.recordedBalance !== null || values.recordedEquity !== null ? new Date() : null,
      })
      .returning({ id: schema.tjAccounts.id, slug: schema.tjAccounts.slug });

    const phaseValues = input.phases.map((p, i) => ({
      accountId: account.id,
      position: i + 1,
      name: p.name,
      kind: p.kind,
      status: i === 0 ? "active" : "pending",
      startedOn: i === 0 ? startedOn : null,
      startingBalance: input.startingBalance,
      rules: p.rules,
      rulesSource: p.ruleTemplateId ? `Copied from template "${nameById.get(p.ruleTemplateId) ?? "deleted template"}"` : "Typed directly",
    }));
    const insertedPhases = await tx
      .insert(schema.tjAccountPhases)
      .values(phaseValues)
      .returning({ id: schema.tjAccountPhases.id, position: schema.tjAccountPhases.position });

    if (input.purchaseFee && input.purchaseFee > 0) {
      const firstPhase = insertedPhases.find((p) => p.position === 1);
      await tx.insert(schema.tjTransactions).values({
        firmId: input.firmId,
        accountId: account.id,
        phaseId: firstPhase?.id ?? null,
        kind: "purchase",
        amount: Math.abs(input.purchaseFee),
        currency: input.purchaseCurrency || input.currency,
        occurredOn: startedOn ?? toDateKey(new Date()) ?? new Date().toISOString().slice(0, 10),
        notes: "",
      });
    }
    return account;
  });
}

export async function updateAccount(id: string, input: AccountUpdateValues): Promise<{ id: string; slug: string }> {
  const values = writeValues(input);
  const [row] = await db()
    .update(schema.tjAccounts)
    .set({
      ...values,
      recordedAt: values.recordedBalance !== null || values.recordedEquity !== null ? new Date() : null,
    })
    .where(eq(schema.tjAccounts.id, id))
    .returning({ id: schema.tjAccounts.id, slug: schema.tjAccounts.slug });
  if (!row) throw new JournalError("That account no longer exists.");
  return row;
}

export async function updateAccountStatus(id: string, status: AccountStatus): Promise<{ id: string }> {
  const [row] = await db().update(schema.tjAccounts).set({ status }).where(eq(schema.tjAccounts.id, id)).returning({ id: schema.tjAccounts.id });
  if (!row) throw new JournalError("That account no longer exists.");
  return row;
}

/** Private / public / partly public. "Partly public" keeps the figures chosen on the edit form. */
export async function updateAccountVisibility(id: string, visibility: Visibility): Promise<{ id: string }> {
  const [row] = await db().update(schema.tjAccounts).set({ visibility }).where(eq(schema.tjAccounts.id, id)).returning({ id: schema.tjAccounts.id });
  if (!row) throw new JournalError("That account no longer exists.");
  return row;
}

export type NewPhaseSpec = { name: string; kind: PhaseKind; ruleTemplateId: string | null; rules: PhaseRules };

async function describeRulesSource(ruleTemplateId: string | null): Promise<string> {
  if (!ruleTemplateId) return "Typed directly";
  const [row] = await db().select({ name: schema.tjRuleTemplates.name }).from(schema.tjRuleTemplates).where(eq(schema.tjRuleTemplates.id, ruleTemplateId)).limit(1);
  return `Copied from template "${row?.name ?? "deleted template"}"`;
}

export async function passPhase(input: {
  accountId: string;
  phaseId: string;
  endedOn: string;
  endingBalance: number;
  nextStartingBalance?: number | null;
  newPhase?: NewPhaseSpec | null;
}): Promise<{ nextActivated: boolean }> {
  const rulesSource = input.newPhase ? await describeRulesSource(input.newPhase.ruleTemplateId) : "";
  return db().transaction(async (tx) => {
    const [current] = await tx.select().from(schema.tjAccountPhases).where(eq(schema.tjAccountPhases.id, input.phaseId)).limit(1);
    if (!current || current.accountId !== input.accountId) throw new JournalError("That phase no longer exists.");
    if (current.status !== "active") throw new JournalError("Only the active phase can be passed.");
    await tx
      .update(schema.tjAccountPhases)
      .set({ status: "passed", endedOn: input.endedOn, endingBalance: input.endingBalance })
      .where(eq(schema.tjAccountPhases.id, current.id));

    const [next] = await tx
      .select()
      .from(schema.tjAccountPhases)
      .where(and(eq(schema.tjAccountPhases.accountId, input.accountId), eq(schema.tjAccountPhases.position, current.position + 1)))
      .limit(1);
    const nextStart = input.nextStartingBalance ?? current.startingBalance;
    let activatedKind: string | null = null;

    if (next) {
      if (next.status !== "pending") throw new JournalError("The next phase is not pending, so it cannot be activated.");
      await tx
        .update(schema.tjAccountPhases)
        .set({ status: "active", startedOn: input.endedOn, startingBalance: nextStart })
        .where(eq(schema.tjAccountPhases.id, next.id));
      activatedKind = next.kind;
    } else if (input.newPhase) {
      const [inserted] = await tx
        .insert(schema.tjAccountPhases)
        .values({
          accountId: input.accountId,
          position: current.position + 1,
          name: input.newPhase.name,
          kind: input.newPhase.kind,
          status: "active",
          startedOn: input.endedOn,
          startingBalance: nextStart,
          rules: input.newPhase.rules,
          rulesSource,
        })
        .returning({ kind: schema.tjAccountPhases.kind });
      activatedKind = inserted.kind;
    }

    const nextActivated = !!(next || input.newPhase);
    const accountStatus: AccountStatus = activatedKind === "funded" ? "funded" : nextActivated ? "active" : "passed";
    await tx.update(schema.tjAccounts).set({ status: accountStatus }).where(eq(schema.tjAccounts.id, input.accountId));
    return { nextActivated };
  });
}

export async function failPhase(input: { accountId: string; phaseId: string; endedOn: string; endingBalance: number }): Promise<void> {
  await db().transaction(async (tx) => {
    const [current] = await tx.select().from(schema.tjAccountPhases).where(eq(schema.tjAccountPhases.id, input.phaseId)).limit(1);
    if (!current || current.accountId !== input.accountId) throw new JournalError("That phase no longer exists.");
    if (current.status !== "active") throw new JournalError("Only the active phase can be failed.");
    await tx
      .update(schema.tjAccountPhases)
      .set({ status: "failed", endedOn: input.endedOn, endingBalance: input.endingBalance })
      .where(eq(schema.tjAccountPhases.id, current.id));
    await tx.update(schema.tjAccounts).set({ status: "failed" }).where(eq(schema.tjAccounts.id, input.accountId));
  });
}

export async function addPhase(
  accountId: string,
  input: { name: string; kind: PhaseKind; ruleTemplateId: string | null; rules: PhaseRules; startingBalance?: number | null; activate?: boolean },
): Promise<{ id: string }> {
  const rulesSource = await describeRulesSource(input.ruleTemplateId);
  return db().transaction(async (tx) => {
    const existing = await tx.select().from(schema.tjAccountPhases).where(eq(schema.tjAccountPhases.accountId, accountId)).orderBy(desc(schema.tjAccountPhases.position)).limit(1);
    if (!existing.length) throw new JournalError("That account no longer exists.");
    if (input.activate) {
      const [active] = await tx.select({ id: schema.tjAccountPhases.id }).from(schema.tjAccountPhases).where(and(eq(schema.tjAccountPhases.accountId, accountId), eq(schema.tjAccountPhases.status, "active"))).limit(1);
      if (active) throw new JournalError("Finish the current phase before activating a new one.");
    }
    const [row] = await tx
      .insert(schema.tjAccountPhases)
      .values({
        accountId,
        position: existing[0].position + 1,
        name: input.name,
        kind: input.kind,
        status: input.activate ? "active" : "pending",
        startedOn: input.activate ? toDateKey(new Date()) : null,
        startingBalance: input.startingBalance ?? existing[0].startingBalance,
        rules: input.rules,
        rulesSource,
      })
      .returning({ id: schema.tjAccountPhases.id });
    return row;
  });
}

/** Edits only this phase's own copy of the rules — the template it came from (if any) is untouched. */
export async function updatePhaseRules(phaseId: string, rules: PhaseRules): Promise<{ id: string }> {
  const [row] = await db()
    .update(schema.tjAccountPhases)
    .set({ rules, rulesSource: "Edited by hand" })
    .where(eq(schema.tjAccountPhases.id, phaseId))
    .returning({ id: schema.tjAccountPhases.id });
  if (!row) throw new JournalError("That phase no longer exists.");
  return row;
}

export async function recordSnapshot(
  accountId: string,
  input: { phaseId: string | null; takenAt: Date; balance: number | null; equity: number | null; note: string },
): Promise<{ id: string }> {
  if (input.balance === null && input.equity === null) throw new JournalError("Enter a balance or an equity figure.");
  const [row] = await db()
    .insert(schema.tjAccountSnapshots)
    .values({ accountId, phaseId: input.phaseId, takenAt: input.takenAt, balance: input.balance, equity: input.equity, source: "manual", note: input.note })
    .returning({ id: schema.tjAccountSnapshots.id });
  return row;
}

export async function deleteSnapshot(id: string): Promise<void> {
  const res = await db().delete(schema.tjAccountSnapshots).where(eq(schema.tjAccountSnapshots.id, id)).returning({ id: schema.tjAccountSnapshots.id });
  if (!res.length) throw new JournalError("That reading no longer exists.");
}

export async function deleteAccount(id: string): Promise<{ nickname: string }> {
  const [acct] = await db().select({ nickname: schema.tjAccounts.nickname }).from(schema.tjAccounts).where(eq(schema.tjAccounts.id, id)).limit(1);
  if (!acct) throw new JournalError("That account no longer exists.");
  // Counts trades in Recently deleted too: they still belong to the account until deleted permanently.
  const [{ n, deleted }] = await db()
    .select({ n: count(), deleted: count(schema.tjTrades.deletedAt) })
    .from(schema.tjTrades)
    .where(eq(schema.tjTrades.accountId, id));
  if (Number(n) > 0) {
    const inBin = Number(deleted) ? ` (${deleted} of them in Recently deleted)` : "";
    throw new JournalError(`This account has ${n} trade${Number(n) === 1 ? "" : "s"}${inBin}. Archive it instead of deleting it.`);
  }
  await db().delete(schema.tjAccounts).where(eq(schema.tjAccounts.id, id));
  return acct;
}

/* ---------------------------- Phases across accounts ------------------------ */

export type PhaseListRow = PhaseRow & {
  accountNickname: string;
  accountSlug: string;
  assetClass: AssetClass;
  firmId: string | null;
  firmName: string | null;
};

export async function listPhases(filter: { assetClass?: AssetClass; status?: PhaseStatus; firmId?: string } = {}): Promise<PhaseListRow[]> {
  const where: SQL[] = [];
  if (filter.assetClass) where.push(eq(schema.tjAccounts.assetClass, filter.assetClass));
  if (filter.status) where.push(eq(schema.tjAccountPhases.status, filter.status));
  if (filter.firmId) where.push(eq(schema.tjAccounts.firmId, filter.firmId));
  const rows = await db()
    .select({
      id: schema.tjAccountPhases.id,
      accountId: schema.tjAccountPhases.accountId,
      position: schema.tjAccountPhases.position,
      name: schema.tjAccountPhases.name,
      kind: schema.tjAccountPhases.kind,
      status: schema.tjAccountPhases.status,
      startedOn: schema.tjAccountPhases.startedOn,
      endedOn: schema.tjAccountPhases.endedOn,
      startingBalance: schema.tjAccountPhases.startingBalance,
      endingBalance: schema.tjAccountPhases.endingBalance,
      rules: schema.tjAccountPhases.rules,
      rulesSource: schema.tjAccountPhases.rulesSource,
      notes: schema.tjAccountPhases.notes,
      createdAt: schema.tjAccountPhases.createdAt,
      accountNickname: schema.tjAccounts.nickname,
      accountSlug: schema.tjAccounts.slug,
      assetClass: schema.tjAccounts.assetClass,
      firmId: schema.tjAccounts.firmId,
      firmName: schema.tjPropFirms.name,
    })
    .from(schema.tjAccountPhases)
    .innerJoin(schema.tjAccounts, eq(schema.tjAccounts.id, schema.tjAccountPhases.accountId))
    .leftJoin(schema.tjPropFirms, eq(schema.tjPropFirms.id, schema.tjAccounts.firmId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(schema.tjAccountPhases.startedOn), asc(schema.tjAccounts.nickname), asc(schema.tjAccountPhases.position));
  return rows.map((r) => ({ ...toPhaseRow(r), accountNickname: r.accountNickname, accountSlug: r.accountSlug, assetClass: r.assetClass as AssetClass, firmId: r.firmId, firmName: r.firmName }));
}
