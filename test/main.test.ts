import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { manifest } from "../manifest.ts";
import {
  installStart,
  installComplete,
  uninstall,
  handleWebhook,
  verifyWebflowSignature,
  authorizationUrl,
  normaliseWebhookBody,
  RETIRED_MESSAGE,
} from "../src/main.ts";
import { WebflowErrorCode } from "../src/error.ts";

async function codeOf(p: Promise<unknown>): Promise<{ code?: string | undefined; message?: string | undefined }> {
  try {
    await p;
  } catch (e) {
    const err = e as { code?: string | undefined; message?: string | undefined };
    return { code: err.code, message: err.message };
  }
  return {};
}

describe("webflow manifest", () => {
  test("slug is 'webflow'", () => {
    expect(manifest.slug).toBe("webflow");
  });

  test("attribution.trailblazer is omitted (platform-assigned)", () => {
    expect(manifest.attribution?.trailblazer).toBeUndefined();
  });

  test("declares webhook subscribe for form.submitted", () => {
    const wh = manifest.permissions.find((p) => p.domain === "webhooks");
    expect(wh?.qualifier).toContain("webflow.form.submitted");
  });

  test("declares 1-table schema", () => {
    expect(manifest.schema?.tables).toEqual(["webflow_form_submissions"]);
  });

  test("declares no hooks; webhookIngress is declared and covered by test/receive.test.ts", () => {
    const m = manifest as unknown as Record<string, unknown>;
    expect(m["hooks"]).toBeUndefined();
    expect(m["webhook_ingress"]).toHaveLength(1);
  });

  test("declares no requires: PENDING platform support (no `webflow` OAuth provider in the registry)", () => {
    const m = manifest as unknown as Record<string, unknown>;
    expect(m["requires"]).toBeUndefined();
    const header = readFileSync(join(import.meta.dir, "..", "manifest.ts"), "utf8");
    expect(header).toContain("PENDING platform support");
    expect(header).toContain("webflow-api");
    expect(header).toContain("oauth2_authorization_code");
    expect(header).toContain("cms:read cms:write forms:read sites:read");
  });
});

describe("webflow authorizationUrl", () => {
  test("builds Webflow OAuth URL with default scopes", () => {
    const url = authorizationUrl("cid", "https://k9o/cb", "s-001");
    expect(url).toContain("webflow.com/oauth/authorize?");
    expect(url).toContain("scope=cms%3Aread+cms%3Awrite+forms%3Aread+sites%3Aread");
  });

  test("respects custom scopes", () => {
    const url = authorizationUrl("cid", "r", "s", ["sites:read"]);
    expect(url).toContain("scope=sites%3Aread");
  });

  test("carries no secret parameter", () => {
    const url = authorizationUrl("cid", "r", "s");
    expect(url).not.toContain("secret");
  });
});

describe("webflow retired credential handling", () => {
  test("installStart rejects with the credential-broker-unavailable code", async () => {
    const r = await codeOf(installStart({ config: {}, state: "s" }));
    expect(r.code).toBe(WebflowErrorCode.CREDENTIAL_BROKER_UNAVAILABLE);
    expect(r.message).toBe(RETIRED_MESSAGE);
  });

  test("installComplete rejects with the credential-broker-unavailable code", async () => {
    const r = await codeOf(installComplete({ code: "x", state: "s" }));
    expect(r.code).toBe(WebflowErrorCode.CREDENTIAL_BROKER_UNAVAILABLE);
    expect(r.message).toBe(RETIRED_MESSAGE);
  });

  test("handleWebhook rejects with the credential-broker-unavailable code", async () => {
    const r = await codeOf(handleWebhook({ headers: {}, rawBody: "{}" }));
    expect(r.code).toBe(WebflowErrorCode.CREDENTIAL_BROKER_UNAVAILABLE);
    expect(r.message).toBe(RETIRED_MESSAGE);
  });

  test("verifyWebflowSignature rejects with the credential-broker-unavailable code", async () => {
    const r = await codeOf(verifyWebflowSignature("s", "1", "{}", "sig"));
    expect(r.code).toBe(WebflowErrorCode.CREDENTIAL_BROKER_UNAVAILABLE);
  });

  test("code constant is WEBFLOW_CREDENTIAL_BROKER_UNAVAILABLE", () => {
    expect(WebflowErrorCode.CREDENTIAL_BROKER_UNAVAILABLE).toBe("WEBFLOW_CREDENTIAL_BROKER_UNAVAILABLE");
  });

  test("uninstall is a no-op that returns undefined", () => {
    expect(uninstall()).toBeUndefined();
  });

  test("no file in src/ mentions the retired credential vocabulary", () => {
    const dir = join(import.meta.dir, "..", "src");
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const text = readFileSync(join(dir, f), "utf8");
      for (const word of ["kibo", "client_secret", "refresh_token", "Authorization", "process.env"]) {
        expect(`${f}:${word}:${text.includes(word)}`).toBe(`${f}:${word}:false`);
      }
    }
  });
});

describe("webflow normaliseWebhookBody (pure, no verification)", () => {
  test("normalises a form_submission event", () => {
    const body = JSON.stringify({
      _id: "evt-001",
      triggerType: "form_submission",
      payload: {
        siteId: "site_xyz",
        formId: "form_abc",
        name: "Contact Us",
        submittedAt: "2026-05-16T10:00:00Z",
        data: { email: "user@example.com", message: "Hello" },
      },
    });
    const r = normaliseWebhookBody(body);
    expect(r.accepted).toBe(true);
    if (r.accepted && r.eventType === "form_submission") {
      expect(r.event.eventId).toBe("evt-001");
      expect(r.event.siteId).toBe("site_xyz");
      expect(r.event.formId).toBe("form_abc");
      expect(r.event.formName).toBe("Contact Us");
      expect(r.event.submittedAtMs).toBe(Date.parse("2026-05-16T10:00:00Z"));
      expect(r.event.data["email"]).toBe("user@example.com");
    } else {
      throw new Error("expected form_submission");
    }
  });

  test("unknown trigger type is accepted as unknown", () => {
    const r = normaliseWebhookBody(JSON.stringify({ triggerType: "site_publish" }));
    expect(r).toEqual({ accepted: true, eventType: "unknown", triggerType: "site_publish" });
  });

  test("invalid JSON and non-object bodies are rejected", () => {
    expect(normaliseWebhookBody("{nope")).toEqual({ accepted: false, reason: "invalid JSON body" });
    expect(normaliseWebhookBody("[1]")).toEqual({ accepted: false, reason: "invalid JSON body" });
    expect(normaliseWebhookBody("null")).toEqual({ accepted: false, reason: "invalid JSON body" });
  });
});
