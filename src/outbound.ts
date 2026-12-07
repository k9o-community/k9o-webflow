/**
 * k9o-webflow: outbound Webflow Data API operations behind the credential seam.
 *
 * No code in this file reads, stores, decrypts or forwards a vendor
 * credential. Every request is handed to an injected `AuthenticatedSender`
 * which mirrors the platform oracle verb `authenticated_send(role, request)`:
 * the extension builds the canonical request (method, path, headers, body);
 * the platform attaches the credential inside its own boundary, sends the
 * request to the destination the install binds (never one the extension
 * names), and returns only the downstream response.
 *
 * That verb is not extension-callable yet, so the production default
 * (`refusingSender`) refuses every call with
 * WEBFLOW_CREDENTIAL_BROKER_UNAVAILABLE. It performs no network I/O.
 *
 * Operations: createCmsItem, publishItems.
 */

import { ExtensionError, WebflowErrorCode } from "./error.ts";

// ---------------------------------------------------------------------------
// Seam
// ---------------------------------------------------------------------------

/** Credential role name the install binds for Webflow API calls. */
export const WEBFLOW_API_ROLE = "webflow-api";

export type SenderRequest = {
  method: string;
  /** Path-relative request target (e.g. `/v2/collections/c1/items`). */
  url: string;
  headers?: Record<string, string>;
  body?: string;
};

export type SenderResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
};

/** Mirrors the oracle verb `authenticated_send(role, request)`. */
export interface AuthenticatedSender {
  send(role: string, request: SenderRequest): Promise<SenderResponse>;
}

/** Production default: refuses until the platform verb exists. */
export const refusingSender: AuthenticatedSender = {
  async send(): Promise<SenderResponse> {
    throw new ExtensionError(
      WebflowErrorCode.CREDENTIAL_BROKER_UNAVAILABLE,
      "Webflow calls require the platform's authenticated-send verb, which is not available yet. " +
        "No request was made.",
    );
  },
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CmsItem = {
  id?: string;
  fieldData: Record<string, unknown>;
  isDraft?: boolean;
  isArchived?: boolean;
};

// ---------------------------------------------------------------------------
// Request helper with centralised error mapping
// ---------------------------------------------------------------------------

const MAX_ERROR_BODY = 500;

function header(headers: Record<string, string>, name: string): string | undefined {
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(headers ?? {})) {
    if (k.toLowerCase() === want) return v;
  }
  return undefined;
}

function truncate(text: string): string {
  return text.length > MAX_ERROR_BODY ? `${text.slice(0, MAX_ERROR_BODY)}...` : text;
}

function invalid(message: string): ExtensionError {
  return new ExtensionError(WebflowErrorCode.VALIDATION_ERROR, message);
}

function idSegment(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw invalid(`${name} must be a non-empty string.`);
  }
  return encodeURIComponent(value);
}

async function callWebflow(
  sender: AuthenticatedSender,
  method: "POST",
  path: string,
  body: unknown,
): Promise<unknown> {
  const request: SenderRequest = {
    method,
    url: path,
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };

  const res = await sender.send(WEBFLOW_API_ROLE, request);
  const status = res.status;

  if (status === 429) {
    const retryAfter = header(res.headers, "retry-after");
    throw new ExtensionError(
      WebflowErrorCode.RATE_LIMITED,
      `Webflow rate limit reached; retry after ${retryAfter ?? "unknown"}`,
      { status, retryAfter: retryAfter ?? null, path },
    );
  }
  if (status === 401 || status === 403) {
    throw new ExtensionError(WebflowErrorCode.AUTH_FAILED, `Webflow rejected the request (${status}).`, {
      status,
      path,
    });
  }
  if (status === 404) {
    throw new ExtensionError(WebflowErrorCode.NOT_FOUND, `Webflow resource not found at ${path}.`, {
      status,
      path,
    });
  }
  if (status < 200 || status >= 300) {
    throw new ExtensionError(
      WebflowErrorCode.API_ERROR,
      `Webflow API error ${status}: ${truncate(res.body ?? "")}`,
      { status, path, body: truncate(res.body ?? "") },
    );
  }

  if (status === 204 || !res.body) return undefined;
  try {
    return JSON.parse(res.body);
  } catch {
    throw new ExtensionError(
      WebflowErrorCode.API_ERROR,
      `Webflow returned a non-JSON response at ${method} ${path}`,
      { status, path, body: truncate(res.body) },
    );
  }
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

/** createCmsItem: POST /v2/collections/{collectionId}/items */
export async function createCmsItem(
  collectionId: string,
  item: CmsItem,
  sender: AuthenticatedSender = refusingSender,
): Promise<unknown> {
  const coll = idSegment(collectionId, "collectionId");
  return callWebflow(sender, "POST", `/v2/collections/${coll}/items`, {
    fieldData: item.fieldData,
    isDraft: item.isDraft ?? false,
    isArchived: item.isArchived ?? false,
  });
}

/** publishItems: POST /v2/collections/{collectionId}/items/publish */
export async function publishItems(
  collectionId: string,
  itemIds: string[],
  sender: AuthenticatedSender = refusingSender,
): Promise<unknown> {
  if (!Array.isArray(itemIds) || itemIds.length === 0) {
    throw invalid("publishItems requires at least one itemId.");
  }
  const coll = idSegment(collectionId, "collectionId");
  return callWebflow(sender, "POST", `/v2/collections/${coll}/items/publish`, { itemIds });
}
