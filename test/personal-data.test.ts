import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { manifest } from "../manifest.ts";

const PKG = join(import.meta.dir, "..");

type Entry = {
  table: string;
  no_personal_data?: true;
  subject_kind?: string;
  subject_column?: string;
  columns?: { name: string; class: string }[];
  reviewed_columns?: { name: string; reason: string }[];
};
const pd = ((manifest as unknown as { personal_data?: Entry[] }).personal_data ?? []) as Entry[];

const sql = readdirSync(join(PKG, "migrations"))
  .filter((f) => f.endsWith(".up.sql"))
  .sort()
  .map((f) => readFileSync(join(PKG, "migrations", f), "utf8"))
  .join("\n");

/** table -> column -> type, from the CREATE TABLE bodies. */
function parseTables(text: string): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  const re = /CREATE TABLE(?: IF NOT EXISTS)?\s+(\w+)\s*\(([\s\S]*?)\n\);/g;
  for (const m of text.matchAll(re)) {
    const cols = new Map<string, string>();
    for (const raw of m[2]!.split("\n")) {
      const line = raw.replace(/--.*$/, "").trim();
      if (!line || /^(UNIQUE|PRIMARY|CONSTRAINT|FOREIGN|CHECK)\b/i.test(line)) continue;
      const [name, type] = line.split(/\s+/);
      if (name && type) cols.set(name, type.replace(/[,(].*$/, "").toUpperCase());
    }
    out.set(m[1]!, cols);
  }
  return out;
}
const tables = parseTables(sql);
const COVERED = new Set(["JSONB", "JSON", "NUMERIC", "DECIMAL", "INET", "CIDR", "MONEY"]);

describe("personal_data declarations", () => {
  test("every table in schema.tables has exactly one entry, and there is no other entry", () => {
    expect(pd.map((e) => e.table).sort()).toEqual([...manifest.schema!.tables].sort());
  });

  test("the migration defines every declared table", () => {
    for (const t of manifest.schema!.tables) expect(tables.has(t)).toBe(true);
  });

  test("each subject_column and column name exists in that table's CREATE TABLE", () => {
    for (const e of pd) {
      const cols = tables.get(e.table);
      expect(cols).toBeDefined();
      if (e.subject_column) expect(cols!.has(e.subject_column)).toBe(true);
      for (const c of e.columns ?? []) expect(cols!.has(c.name)).toBe(true);
      for (const c of e.reviewed_columns ?? []) {
        expect(cols!.has(c.name)).toBe(true);
        expect(c.reason.length).toBeGreaterThanOrEqual(1);
        expect(c.reason.length).toBeLessThanOrEqual(200);
      }
    }
  });

  test("every covered-type column (and any email or phone column) of a declared table is in columns or reviewed_columns", () => {
    for (const e of pd) {
      const named = new Set([...(e.columns ?? []).map((c) => c.name), ...(e.reviewed_columns ?? []).map((c) => c.name)]);
      for (const [name, type] of tables.get(e.table)!) {
        const covered = COVERED.has(type) || /^(email|phone)$/i.test(name);
        if (covered) expect(`${e.table}.${name}:${named.has(name)}`).toBe(`${e.table}.${name}:true`);
      }
    }
  });

  test("a non-empty entry names a subject kind (never external) and subject_column; no_personal_data entries carry no columns", () => {
    for (const e of pd) {
      if (e.no_personal_data) {
        expect(e.subject_kind).toBeUndefined();
        expect(e.columns).toBeUndefined();
      } else {
        expect(e.subject_kind).not.toBe("external");
        expect(e.subject_column).toBeDefined();
      }
    }
  });

  test("a contact entry is keyed by an email column that is declared class contact (a vendor id is not a valid subject)", () => {
    for (const e of pd) {
      if (e.subject_kind !== "contact") continue;
      expect(e.subject_column).toMatch(/email/i);
      expect(e.columns?.find((c) => c.name === e.subject_column)?.class).toBe("contact");
    }
  });

  test("tables create is not granted", () => {
    expect(manifest.permissions.some((p) => p.domain === "tables" && p.action === "create")).toBe(false);
  });
});
