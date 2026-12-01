/**
 * Import format presets. A preset is a suggested column mapping (by common
 * header aliases) the wizard pre-fills; the user can still override any
 * field in the mapping step ("Custom" starts with nothing filled in).
 * Pure and client-safe.
 */

export type TargetField =
  | "externalId"
  | "symbol"
  | "direction"
  | "quantity"
  | "openTime"
  | "closeTime"
  | "entryPrice"
  | "exitPrice"
  | "stopLoss"
  | "takeProfit"
  | "commission"
  | "financing"
  | "otherCosts"
  | "profit";

export const REQUIRED_FIELDS: TargetField[] = ["direction", "quantity", "openTime", "entryPrice"];

export const TARGET_FIELD_LABELS: Record<TargetField, string> = {
  externalId: "Ticket / position id",
  symbol: "Symbol",
  direction: "Direction (buy/sell)",
  quantity: "Lots / size",
  openTime: "Open time",
  closeTime: "Close time",
  entryPrice: "Entry price",
  exitPrice: "Exit (close) price",
  stopLoss: "Stop loss",
  takeProfit: "Take profit",
  commission: "Commission",
  financing: "Swap / funding",
  otherCosts: "Other costs",
  profit: "Broker profit (manual P&L)",
};

/** `mt4_eurusd` is the legacy id of the MetaTrader preset (kept so older import batches still read). */
export type ImportPresetId = "mt4_forex" | "mt4_eurusd" | "generic_crypto" | "custom";

export const IMPORT_PRESETS: { id: ImportPresetId; label: string; description: string; onlySymbol?: string; forexOnly?: boolean }[] = [
  {
    id: "mt4_forex",
    label: "MetaTrader 4/5 history (Forex)",
    description:
      "The Account History export from MT4/MT5. Rows whose symbol matches one of your active Forex pairs are imported; any other symbol is skipped and listed, never created.",
    forexOnly: true,
  },
  {
    id: "generic_crypto",
    label: "Generic crypto CSV",
    description: "A simple trade-history export: ticket, open/close time, side, size, symbol, prices, fees, funding, P&L.",
  },
  { id: "custom", label: "Custom", description: "Map each column yourself." },
];

/** Header aliases tried in order, case-insensitively, for a preset's auto-mapping. */
const ALIASES: Record<ImportPresetId, Partial<Record<TargetField, string[]>>> = {
  mt4_forex: {
    externalId: ["Ticket", "Position", "Order"],
    openTime: ["Open Time", "Open Time (UTC)", "Time"],
    direction: ["Type"],
    quantity: ["Volume", "Size", "Lots"],
    symbol: ["Symbol", "Item"],
    entryPrice: ["Price", "Open Price"],
    stopLoss: ["S / L", "S/L", "Stop Loss"],
    takeProfit: ["T / P", "T/P", "Take Profit"],
    closeTime: ["Close Time"],
    exitPrice: ["Price.1", "Close Price"],
    commission: ["Commission"],
    financing: ["Swap"],
    profit: ["Profit"],
  },
  mt4_eurusd: {},
  generic_crypto: {
    externalId: ["Ticket", "Id", "Order Id", "Trade Id"],
    openTime: ["Open Time", "Entry Time", "Opened At"],
    direction: ["Side", "Direction", "Type"],
    quantity: ["Size", "Quantity", "Amount"],
    symbol: ["Symbol", "Instrument", "Market", "Pair"],
    entryPrice: ["Entry Price", "Open Price", "Avg Entry Price"],
    exitPrice: ["Exit Price", "Close Price", "Avg Exit Price"],
    closeTime: ["Close Time", "Exit Time", "Closed At"],
    commission: ["Fees", "Fee", "Commission"],
    financing: ["Funding", "Funding Fee"],
    profit: ["PnL", "P&L", "Profit", "Realized PnL"],
  },
  custom: {},
};

function normalize(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Best-effort auto mapping of a preset's target fields onto the file's own headers. */
export function autoMapPreset(presetId: ImportPresetId, headers: string[]): Partial<Record<TargetField, string>> {
  const aliasesFor = ALIASES[presetId === "mt4_eurusd" ? "mt4_forex" : presetId];
  const byNormalized = new Map(headers.map((h) => [normalize(h), h] as const));
  const out: Partial<Record<TargetField, string>> = {};
  for (const [field, names] of Object.entries(aliasesFor) as [TargetField, string[]][]) {
    for (const name of names) {
      const hit = byNormalized.get(normalize(name));
      if (hit) {
        out[field] = hit;
        break;
      }
    }
  }
  return out;
}

export type DateFormat = "dmy" | "mdy" | "ymd" | "iso";
export const DATE_FORMATS: { id: DateFormat; label: string; example: string }[] = [
  { id: "iso", label: "ISO (2026-11-20 14:30)", example: "2026-11-20 14:30:00" },
  { id: "ymd", label: "Year/Month/Day", example: "2026.11.20 14:30" },
  { id: "dmy", label: "Day/Month/Year", example: "20.11.2026 14:30" },
  { id: "mdy", label: "Month/Day/Year", example: "11/20/2026 14:30" },
];

/** Direction aliases recognised in the "direction" column (case-insensitive). */
export const DIRECTION_ALIASES: Record<string, "long" | "short"> = {
  buy: "long",
  long: "long",
  b: "long",
  sell: "short",
  short: "short",
  s: "short",
};

/** Label for a stored batch format, including the legacy MetaTrader id. */
export function importFormatLabel(format: string): string {
  if (format === "mt4_eurusd") return "MetaTrader 4/5 history";
  return IMPORT_PRESETS.find((p) => p.id === format)?.label ?? format;
}
