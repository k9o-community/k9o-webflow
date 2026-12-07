import { describe, expect, test } from "bun:test";
import { makeWebhookIngress, HookRejectedError } from "@k9o/extension-runtime";
import { receiveWebflowEvent, registerReceiver, WEBHOOK_PATH, type ReceiverTables } from "../src/receive.ts";
import { manifest } from "../manifest.ts";

function fakeTables() {
  const store = new Map<string, Map<string, Record<string, unknown>>>();
  const writes: Record<string, unknown>[] = [];
  const tables: ReceiverTables = {
    async upsert(table, values, opts) {
      const row = values as Record<string, unknown>;
      const key = opts.conflictTarget.map((c) => String(row[c])).join("|");
      const t = store.get(table) ?? new Map();
      store.set(table, t);
      t.set(key, { ...(t.get(key) ?? {}), ...row });
      writes.push(row);
      return { rows: [], rowCount: 1 } as never;
    },
  };
  return { tables, store, writes };
}

const form = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ triggerType: "form_submission", _id: "ev-1", payload: { siteId: "s-1", formId: "f-1", name: "Contact", submittedAt: "2026-11-05T08:00:00.000Z", data: { email: "a@x.test", message: "hi" }, ...over } });

describe("receiveWebflowEvent", () => {
  test("stores a form submission under its Webflow event id", async () => {
    const f = fakeTables();
    const r = await receiveWebflowEvent({ body: form(), deliveryId: "d-1" }, f.tables);
    expect(r).toEqual({ stored: true, eventType: "form_submission", eventId: "ev-1" });
    const row = f.store.get("webflow_form_submissions")!.get("ev-1")!;
    expect(row).toMatchObject({ site_id: "s-1", form_id: "f-1", form_name: "Contact", submitted_at: "2026-11-05T08:00:00.000Z" });
    expect(JSON.parse(row["data"] as string)).toEqual({ email: "a@x.test", message: "hi" });
  });

  test("the submitter's email is extracted into submitter_email; with none, data is NULL", async () => {
    const f = fakeTables();
    await receiveWebflowEvent({ body: form(), deliveryId: "d-1" }, f.tables);
    expect(f.store.get("webflow_form_submissions")!.get("ev-1")!["submitter_email"]).toBe("a@x.test");
    const cases: [Record<string, unknown>, string | null][] = [
      [{ "Work E-Mail": " B@X.test ", other: "c@x.test" }, "b@x.test"],
      [{ note: "reach me at c@x.test", contact: "d@x.test" }, "d@x.test"],
      [{ Email: "not an email", other: "e@x.test" }, "e@x.test"],
      [{ message: "hi", n: 5 }, null],
      [{}, null],
    ];
    for (const [data, want] of cases) {
      const g = fakeTables();
      await receiveWebflowEvent({ body: form({ data }), deliveryId: "d" }, g.tables);
      expect(g.store.get("webflow_form_submissions")!.get("ev-1")!["submitter_email"]).toBe(want);
      const stored = g.store.get("webflow_form_submissions")!.get("ev-1")!["data"];
      if (want === null) expect(stored).toBeNull();
      else expect(JSON.parse(stored as string)).toEqual(data);
    }
  });

  test("a redelivery leaves one row", async () => {
    const f = fakeTables();
    await receiveWebflowEvent({ body: form(), deliveryId: "d-1" }, f.tables);
    await receiveWebflowEvent({ body: form(), deliveryId: "d-2" }, f.tables);
    expect(f.store.get("webflow_form_submissions")!.size).toBe(1);
  });

  test("a submission with no event id is keyed by the delivery id", async () => {
    const f = fakeTables();
    await receiveWebflowEvent({ body: JSON.stringify({ triggerType: "form_submission", payload: { siteId: "s", formId: "f", name: "n", data: {} } }), deliveryId: "d-9" }, f.tables);
    expect([...f.store.get("webflow_form_submissions")!.keys()]).toEqual(["d-9"]);
  });

  test("an unparseable submission time falls back to receipt time rather than throwing", async () => {
    const f = fakeTables();
    const fixed = new Date("2026-11-05T09:00:00.000Z");
    await receiveWebflowEvent({ body: form({ submittedAt: "not a date" }), deliveryId: "d" }, f.tables, () => fixed);
    expect(f.store.get("webflow_form_submissions")!.get("ev-1")!["submitted_at"]).toBe(fixed.toISOString());
  });

  test("another trigger type is acknowledged and stores nothing", async () => {
    const f = fakeTables();
    const r = await receiveWebflowEvent({ body: JSON.stringify({ triggerType: "site_publish" }), deliveryId: "d" }, f.tables);
    expect(r).toEqual({ stored: false, eventType: "unknown" });
    expect(f.writes).toHaveLength(0);
  });

  test("a body that is not a JSON object is refused with a 4xx and writes nothing", async () => {
    const f = fakeTables();
    for (const body of ["not json", "[1]", "null"]) {
      const err = await receiveWebflowEvent({ body, deliveryId: "d" }, f.tables).catch((e) => e);
      expect(err).toBeInstanceOf(HookRejectedError);
    }
    expect(f.writes).toHaveLength(0);
  });
});

describe("registration and manifest", () => {
  test("the handler is reachable through the webhookIngress namespace on the declared path", async () => {
    const f = fakeTables();
    const ingress = makeWebhookIngress();
    registerReceiver(ingress, () => f.tables);
    await ingress.dispatch(WEBHOOK_PATH, { path: WEBHOOK_PATH, deliveryId: "d-1", scheme: "webflow-hmac-sha256", body: form() }, { kind: "webhook", client: {} } as never, "d-1");
    expect(f.store.get("webflow_form_submissions")!.size).toBe(1);
  });

  test("the manifest declares this path with the Webflow scheme, names the host function, and grants tables write", () => {
    const m = manifest as unknown as Record<string, any>;
    expect(m.webhook_ingress).toEqual([{ path: WEBHOOK_PATH, signature_scheme: "webflow-hmac-sha256", signature_header: "x-webflow-signature", enabled: true }]);
    expect(m.surfaces.runtime_api.function).toBe("receive_webhook");
    expect(m.surfaces.background_logic.functions.map((x: { name: string; tier: string }) => [x.name, x.tier])).toEqual([["receive_webhook", "sandbox"]]);
    expect(m.permissions).toContainEqual({ domain: "tables", action: "write", qualifier: "_self" });
  });

  test("submitter_email is stored trimmed and lower-cased", async () => {
    const f = fakeTables();
    await receiveWebflowEvent({ body: form({ data: { Email: "  Mixed.Case@X.Test \n", message: "hi" } }), deliveryId: "d-1" }, f.tables);
    expect(f.store.get("webflow_form_submissions")!.get("ev-1")!["submitter_email"]).toBe("mixed.case@x.test");
    const g = fakeTables();
    await receiveWebflowEvent({ body: form({ data: { contact: " Person@Example.COM ", message: "hi" } }), deliveryId: "d-2" }, g.tables);
    expect(g.store.get("webflow_form_submissions")!.get("ev-1")!["submitter_email"]).toBe("person@example.com");
  });
});
