import { describe, expect, it } from "vitest";
import { parseCsv } from "@/lib/journal/import/csv";
import { duplicateKey, findDuplicateIndices } from "@/lib/journal/import/duplicates";
import { mapRows, parseFileDateTime, zonedTimeToUtc } from "@/lib/journal/import/mapping";
import { autoMapPreset, IMPORT_PRESETS, importFormatLabel } from "@/lib/journal/import/presets";
import { resolveForexSymbol } from "@/lib/journal/import/symbols";

describe("CSV parsing", () => {
  it("splits headers and rows, trimming header names", () => {
    const { headers, rows } = parseCsv("Ticket, Open Time,Symbol\n1,2026-01-01,EURUSD\n2,2026-01-02,BTCUSD\n");
    expect(headers).toEqual(["Ticket", "Open Time", "Symbol"]);
    expect(rows).toEqual([
      ["1", "2026-01-01", "EURUSD"],
      ["2", "2026-01-02", "BTCUSD"],
    ]);
  });

  it("handles quoted fields with embedded commas, quotes and newlines", () => {
    const { headers, rows } = parseCsv('Ticket,Note\n1,"hello, ""world""\nline2"\n2,plain\n');
    expect(headers).toEqual(["Ticket", "Note"]);
    expect(rows[0]).toEqual(["1", 'hello, "world"\nline2']);
    expect(rows[1]).toEqual(["2", "plain"]);
  });

  it("strips a leading BOM and ignores trailing blank lines", () => {
    const { headers, rows } = parseCsv("﻿A,B\n1,2\n\n");
    expect(headers).toEqual(["A", "B"]);
    expect(rows).toEqual([["1", "2"]]);
  });
});

describe("date parsing with time zone", () => {
  it("reads MT4-style dates in UTC", () => {
    const d = parseFileDateTime("2026.03.20 14:30:05", "ymd", "UTC");
    expect(d?.toISOString()).toBe("2026-03-20T14:30:05.000Z");
  });

  it("converts a wall-clock time in a named zone to the right UTC instant", () => {
    // New York is UTC-5 in March before DST begins.
    const d = zonedTimeToUtc(2026, 3, 1, 9, 0, 0, "America/New_York");
    expect(d.toISOString()).toBe("2026-03-01T14:00:00.000Z");
  });

  it("parses day/month/year and month/day/year unambiguously given the format", () => {
    expect(parseFileDateTime("20/03/2026 09:00", "dmy", "UTC")?.toISOString()).toBe("2026-03-20T09:00:00.000Z");
    expect(parseFileDateTime("03/20/2026 09:00", "mdy", "UTC")?.toISOString()).toBe("2026-03-20T09:00:00.000Z");
  });
});

describe("MT4/5 EURUSD mapping", () => {
  const headers = ["Ticket", "Open Time", "Type", "Volume", "Symbol", "Price", "S / L", "T / P", "Close Time", "Price.1", "Commission", "Swap", "Profit"];

  it("auto-maps the preset's target fields from known header names", () => {
    const mapping = autoMapPreset("mt4_eurusd", headers);
    expect(mapping.externalId).toBe("Ticket");
    expect(mapping.quantity).toBe("Volume");
    expect(mapping.financing).toBe("Swap");
    expect(mapping.profit).toBe("Profit");
  });

  it("maps rows, computing direction, keeping only EURUSD and reporting skipped symbols", () => {
    const mapping = autoMapPreset("mt4_eurusd", headers);
    const rows = [
      ["1", "2026.03.20 09:00:00", "buy", "1.00", "EURUSD", "1.0850", "1.0830", "1.0900", "2026.03.20 10:00:00", "1.0875", "-7", "-1.5", "250"],
      ["2", "2026.03.20 09:05:00", "sell", "0.50", "GBPUSD", "1.2500", "", "", "2026.03.20 09:30:00", "1.2480", "-3.5", "0", "100"],
    ];
    const result = mapRows(headers, rows, mapping, { dateFormat: "ymd", timeZone: "UTC", onlySymbol: "EURUSD" });
    expect(result.errors).toEqual([]);
    expect(result.skipped).toEqual([{ row: 2, reason: 'Symbol "GBPUSD" is not EURUSD.' }]);
    expect(result.parsed).toHaveLength(1);
    const t = result.parsed[0];
    expect(t.direction).toBe("long");
    expect(t.quantity).toBe(1);
    expect(t.entryPrice).toBe(1.085);
    expect(t.exitPrice).toBe(1.0875);
    expect(t.commission).toBe(-7);
    expect(t.financing).toBe(-1.5);
    expect(t.profit).toBe(250);
    expect(t.openedAt?.toISOString()).toBe("2026-03-20T09:00:00.000Z");
  });

  it("rejects rows missing a required field instead of guessing", () => {
    const mapping = autoMapPreset("mt4_eurusd", headers);
    const rows = [["3", "", "buy", "1.00", "EURUSD", "1.0850", "", "", "", "", "", "", "0", ""]];
    const result = mapRows(headers, rows, mapping, { dateFormat: "ymd", timeZone: "UTC", onlySymbol: "EURUSD" });
    expect(result.parsed).toEqual([]);
    expect(result.errors.some((e) => e.field === "openTime")).toBe(true);
  });
});

describe("generic crypto mapping", () => {
  const headers = ["Trade Id", "Open Time", "Side", "Size", "Symbol", "Entry Price", "Exit Price", "Close Time", "Fees", "Funding", "P&L"];

  it("auto-maps and parses a crypto row with no symbol restriction", () => {
    const mapping = autoMapPreset("generic_crypto", headers);
    const rows = [["t1", "2026-05-01 00:00:00", "short", "2", "BTCUSDT", "60000", "59000", "2026-05-01 02:00:00", "5", "-1.2", "1995"]];
    const result = mapRows(headers, rows, mapping, { dateFormat: "iso", timeZone: "UTC" });
    expect(result.errors).toEqual([]);
    expect(result.parsed).toHaveLength(1);
    expect(result.parsed[0]).toMatchObject({ direction: "short", quantity: 2, symbol: "BTCUSDT", commission: 5, financing: -1.2, profit: 1995 });
  });
});

describe("duplicate detection", () => {
  it("matches on account + external id when one is present", () => {
    const key = duplicateKey({ accountId: "acc1", externalId: "T123", openedAt: "2026-01-01T00:00:00.000Z", entryPrice: 1.1, quantity: 1 });
    expect(key).toBe("ext:acc1:T123");
  });

  it("falls back to account + open time + entry price + size when there is no external id", () => {
    const key = duplicateKey({ accountId: "acc1", externalId: null, openedAt: "2026-01-01T00:00:00.000Z", entryPrice: 1.1, quantity: 1 });
    expect(key).toBe("oe:acc1:2026-01-01T00:00:00.000Z:1.1:1");
  });

  it("flags rows that already exist and rows that repeat within the same batch", () => {
    const candidates = [
      { accountId: "acc1", externalId: "T1", openedAt: "2026-01-01T00:00:00.000Z", entryPrice: 1.1, quantity: 1 },
      { accountId: "acc1", externalId: "T2", openedAt: "2026-01-02T00:00:00.000Z", entryPrice: 1.2, quantity: 1 },
      { accountId: "acc1", externalId: "T2", openedAt: "2026-01-02T00:00:00.000Z", entryPrice: 1.2, quantity: 1 },
    ];
    const existing = [duplicateKey(candidates[0])];
    const dup = findDuplicateIndices(candidates, existing);
    expect(dup.has(0)).toBe(true); // already in the database
    expect(dup.has(1)).toBe(false); // first occurrence in this batch
    expect(dup.has(2)).toBe(true); // repeats row 1 within the batch
  });
});

describe("Forex symbols matched to configured pairs", () => {
  const configured = ["EURUSD", "GBPUSD", "USDJPY"];

  it("matches exact symbols and common broker spellings, case-insensitively", () => {
    expect(resolveForexSymbol("EURUSD", configured)).toBe("EURUSD");
    expect(resolveForexSymbol("gbpusd", configured)).toBe("GBPUSD");
    expect(resolveForexSymbol("EUR/USD", configured)).toBe("EURUSD");
    expect(resolveForexSymbol("USDJPY.raw", configured)).toBe("USDJPY");
    expect(resolveForexSymbol("GBPUSD-ECN", configured)).toBe("GBPUSD");
    expect(resolveForexSymbol("EURUSDm", configured)).toBe("EURUSD");
    expect(resolveForexSymbol("USDJPY+", configured)).toBe("USDJPY");
  });

  it("never matches a pair that isn't configured, or a different instrument that merely contains one", () => {
    expect(resolveForexSymbol("AUDUSD", configured)).toBeNull();
    expect(resolveForexSymbol("XAUUSD", configured)).toBeNull();
    expect(resolveForexSymbol("EURUSDXYZ12", configured)).toBeNull();
    expect(resolveForexSymbol("", configured)).toBeNull();
    expect(resolveForexSymbol(null, configured)).toBeNull();
  });

  it("imports every configured pair from an MT4/MT5 file and lists the rest as skipped", () => {
    const headers = ["Ticket", "Open Time", "Type", "Volume", "Symbol", "Price", "S / L", "T / P", "Close Time", "Price.1", "Commission", "Swap", "Profit"];
    const preset = IMPORT_PRESETS.find((p) => p.id === "mt4_forex")!;
    expect(preset.forexOnly).toBe(true);
    const mapping = autoMapPreset("mt4_forex", headers);
    const rows = [
      ["1", "2026.03.20 09:00:00", "buy", "1.00", "EURUSD", "1.0850", "1.0830", "1.0900", "2026.03.20 10:00:00", "1.0875", "-7", "-1.5", "250"],
      ["2", "2026.03.20 09:05:00", "sell", "0.50", "GBPUSD.raw", "1.2500", "", "", "2026.03.20 09:30:00", "1.2480", "-3.5", "0", "100"],
      ["3", "2026.03.20 09:10:00", "buy", "0.20", "USDJPY", "150.00", "", "", "2026.03.20 11:00:00", "150.50", "0", "0", "66.45"],
      ["4", "2026.03.20 09:15:00", "buy", "0.10", "XAUUSD", "2300.0", "", "", "2026.03.20 09:45:00", "2310.0", "0", "0", "100"],
    ];
    const result = mapRows(headers, rows, mapping, {
      dateFormat: "ymd",
      timeZone: "UTC",
      resolveSymbol: (raw) => {
        const symbol = resolveForexSymbol(raw, configured);
        return symbol ? { ok: true, symbol } : { ok: false, reason: `Symbol "${raw}" is not one of your active Forex pairs.` };
      },
    });
    expect(result.errors).toEqual([]);
    expect(result.parsed.map((p) => p.symbol)).toEqual(["EURUSD", "GBPUSD", "USDJPY"]);
    expect(result.skipped).toEqual([{ row: 4, reason: 'Symbol "XAUUSD" is not one of your active Forex pairs.' }]);
  });

  it("still reads the legacy MetaTrader preset id on old batches", () => {
    expect(importFormatLabel("mt4_eurusd")).toBe("MetaTrader 4/5 history");
    expect(autoMapPreset("mt4_eurusd", ["Ticket", "Volume"])).toEqual({ externalId: "Ticket", quantity: "Volume" });
  });
});
