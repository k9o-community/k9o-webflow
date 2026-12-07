import { describe, expect, test } from "bun:test";
import {
  createCmsItem,
  publishItems,
  refusingSender,
  WEBFLOW_API_ROLE,
  type AuthenticatedSender,
  type SenderRequest,
  type SenderResponse,
} from "../src/outbound.ts";
import * as main from "../src/main.ts";
import { ExtensionError, WebflowErrorCode } from "../src/error.ts";

type Call = { role: string; request: SenderRequest };

function fakeSender(
  res: Partial<SenderResponse> | ((r: SenderRequest) => Partial<SenderResponse>),
): { sender: AuthenticatedSender; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    sender: {
      async send(role, request) {
        calls.push({ role, request });
        const r = typeof res === "function" ? res(request) : res;
        return { status: 200, headers: {}, body: "", ...r };
      },
    },
  };
}

async function err(p: Promise<unknown>): Promise<ExtensionError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ExtensionError);
    return e as ExtensionError;
  }
  throw new Error("expected rejection");
}

const SECRET_HEADERS = ["authorization", "x-api-key", "api-key", "x-webflow-signature", "cookie"];

describe("createCmsItem", () => {
  test("request shape", async () => {
    const { sender, calls } = fakeSender({ status: 202, body: JSON.stringify({ id: "item_1" }) });
    const out = await createCmsItem("coll-001", { fieldData: { name: "A", slug: "a" } }, sender);
    expect(out).toEqual({ id: "item_1" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.role).toBe(WEBFLOW_API_ROLE);
    expect(WEBFLOW_API_ROLE).toBe("webflow-api");
    const r = calls[0]!.request;
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/v2/collections/coll-001/items");
    expect(r.headers).toEqual({ Accept: "application/json", "Content-Type": "application/json" });
    expect(JSON.parse(r.body!)).toEqual({ fieldData: { name: "A", slug: "a" }, isDraft: false, isArchived: false });
    const names = Object.keys(r.headers!).map((h) => h.toLowerCase());
    for (const s of SECRET_HEADERS) expect(names).not.toContain(s);
    expect(r.url.startsWith("/")).toBe(true);
    expect(r.url).not.toMatch(/^[a-z]+:\/\//i);
  });

  test("isDraft / isArchived pass through", async () => {
    const { sender, calls } = fakeSender({ body: "{}" });
    await createCmsItem("c", { fieldData: {}, isDraft: true, isArchived: true }, sender);
    expect(JSON.parse(calls[0]!.request.body!)).toEqual({ fieldData: {}, isDraft: true, isArchived: true });
  });

  test("collection id is percent-encoded as one segment", async () => {
    const { sender, calls } = fakeSender({ body: "{}" });
    await createCmsItem("a/b ?x", { fieldData: {} }, sender);
    expect(calls[0]!.request.url).toBe("/v2/collections/a%2Fb%20%3Fx/items");
  });

  test("rejects empty collection id without sending", async () => {
    const { sender, calls } = fakeSender({});
    const e = await err(createCmsItem("  ", { fieldData: {} }, sender));
    expect(e.code).toBe(WebflowErrorCode.VALIDATION_ERROR);
    expect(calls).toHaveLength(0);
  });
});

describe("publishItems", () => {
  test("request shape", async () => {
    const { sender, calls } = fakeSender({ body: JSON.stringify({ publishedItemIds: ["i1", "i2"] }) });
    const out = await publishItems("coll-001", ["i1", "i2"], sender);
    expect(out).toEqual({ publishedItemIds: ["i1", "i2"] });
    const r = calls[0]!.request;
    expect(calls[0]!.role).toBe("webflow-api");
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/v2/collections/coll-001/items/publish");
    expect(JSON.parse(r.body!)).toEqual({ itemIds: ["i1", "i2"] });
    expect(r.headers).toEqual({ Accept: "application/json", "Content-Type": "application/json" });
  });

  test("rejects empty itemIds without sending", async () => {
    const { sender, calls } = fakeSender({});
    const e = await err(publishItems("coll-001", [], sender));
    expect(e.code).toBe(WebflowErrorCode.VALIDATION_ERROR);
    expect(e.message).toContain("at least one itemId");
    expect(calls).toHaveLength(0);
  });

  test("rejects empty collection id without sending", async () => {
    const { sender, calls } = fakeSender({});
    const e = await err(publishItems("", ["i"], sender));
    expect(e.code).toBe(WebflowErrorCode.VALIDATION_ERROR);
    expect(calls).toHaveLength(0);
  });
});

describe("response / error mapping", () => {
  test("429 -> RATE_LIMITED with retry-after (case-insensitive header)", async () => {
    const { sender } = fakeSender({ status: 429, headers: { "Retry-After": "30" } });
    const e = await err(publishItems("c", ["i"], sender));
    expect(e.code).toBe(WebflowErrorCode.RATE_LIMITED);
    expect(e.details?.["retryAfter"]).toBe("30");
  });

  test("401 and 403 -> AUTH_FAILED", async () => {
    for (const status of [401, 403]) {
      const { sender } = fakeSender({ status });
      const e = await err(createCmsItem("c", { fieldData: {} }, sender));
      expect(e.code).toBe(WebflowErrorCode.AUTH_FAILED);
    }
  });

  test("404 -> NOT_FOUND", async () => {
    const { sender } = fakeSender({ status: 404 });
    const e = await err(createCmsItem("c", { fieldData: {} }, sender));
    expect(e.code).toBe(WebflowErrorCode.NOT_FOUND);
  });

  test("500 -> API_ERROR with truncated body", async () => {
    const { sender } = fakeSender({ status: 500, body: "x".repeat(900) });
    const e = await err(createCmsItem("c", { fieldData: {} }, sender));
    expect(e.code).toBe(WebflowErrorCode.API_ERROR);
    expect(e.message).toContain("Webflow API error 500");
    expect((e.details?.["body"] as string).length).toBe(503);
  });

  test("3xx -> API_ERROR (only 2xx is success)", async () => {
    for (const status of [301, 399]) {
      const { sender } = fakeSender({ status, body: "{}" });
      const e = await err(createCmsItem("c", { fieldData: {} }, sender));
      expect(e.code).toBe(WebflowErrorCode.API_ERROR);
    }
  });

  test("non-JSON 2xx body -> API_ERROR", async () => {
    const { sender } = fakeSender({ status: 200, body: "<html>" });
    const e = await err(createCmsItem("c", { fieldData: {} }, sender));
    expect(e.code).toBe(WebflowErrorCode.API_ERROR);
  });

  test("empty 2xx body -> undefined", async () => {
    const { sender } = fakeSender({ status: 204, body: "" });
    expect(await publishItems("c", ["i"], sender)).toBeUndefined();
  });
});

describe("refusing sender", () => {
  test("refusingSender.send rejects with the typed code and does no I/O", async () => {
    const realFetch = globalThis.fetch;
    let fetched = 0;
    globalThis.fetch = (async () => {
      fetched++;
      return new Response("{}");
    }) as unknown as typeof globalThis.fetch;
    try {
      const e = await err(refusingSender.send(WEBFLOW_API_ROLE, { method: "POST", url: "/v2/x" }));
      expect(e.code).toBe("WEBFLOW_CREDENTIAL_BROKER_UNAVAILABLE");
      const e2 = await err(createCmsItem("c", { fieldData: {} }));
      expect(e2.code).toBe("WEBFLOW_CREDENTIAL_BROKER_UNAVAILABLE");
      const e3 = await err(publishItems("c", ["i"]));
      expect(e3.code).toBe("WEBFLOW_CREDENTIAL_BROKER_UNAVAILABLE");
      expect(fetched).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("main re-exports the same seam and operations", () => {
    expect(main.createCmsItem).toBe(createCmsItem);
    expect(main.publishItems).toBe(publishItems);
    expect(main.refusingSender).toBe(refusingSender);
    expect(main.WEBFLOW_API_ROLE).toBe(WEBFLOW_API_ROLE);
  });
});
