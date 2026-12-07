/**
 * k9o-webflow: Webflow CMS + form-submission connector.
 *
 * Install and webhook handling RETIRED.
 *
 * No extension holds a client secret, webhook secret or OAuth token. The
 * platform is to run the OAuth code exchange, store and refresh the token, and
 * attach it to outbound calls, and the gateway verifies webhook signatures at
 * runtime. Those platform services are not available yet, so install and
 * webhook handling refuse rather than store secrets. The outbound CMS
 * operations (outbound.ts) refuse for the same reason.
 *
 * What remains is credential-free: the authorize-URL builder and the webhook
 * normaliser (webhook.ts).
 */

import { ExtensionError, WebflowErrorCode } from "./error.ts";

export const RETIRED_MESSAGE =
  "Webflow install and webhook handling are retired until the platform's credential service is available. An extension may not hold a client secret, webhook secret or OAuth token, so the OAuth code exchange, token storage and authenticated send must run in the platform, which does not offer them yet (ruling 2026-10-10).";

// Outbound operations (behind the authenticated-send seam; refuse by default).
export {
  createCmsItem,
  publishItems,
  refusingSender,
  WEBFLOW_API_ROLE,
  type AuthenticatedSender,
  type SenderRequest,
  type SenderResponse,
  type CmsItem,
} from "./outbound.ts";

export {
  normaliseWebhookBody,
  normaliseFormSubmission,
  type FormSubmissionEvent,
  type WebhookNormalised,
} from "./webhook.ts";

function retired(): ExtensionError {
  return new ExtensionError(WebflowErrorCode.CREDENTIAL_BROKER_UNAVAILABLE, RETIRED_MESSAGE);
}

// ---------------------------------------------------------------------------
// OAuth authorize URL (no secret involved)
// ---------------------------------------------------------------------------

const AUTHORIZE_URL = "https://webflow.com/oauth/authorize";

export function authorizationUrl(
  clientId: string,
  redirectUri: string,
  state: string,
  scopes: string[] = ["cms:read", "cms:write", "forms:read", "sites:read"],
): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    state,
    scope: scopes.join(" "),
  });
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

// ---------------------------------------------------------------------------
// Retired entry points
// ---------------------------------------------------------------------------

/** Retired: refuses. See RETIRED_MESSAGE. */
export async function installStart(..._args: unknown[]): Promise<never> {
  throw retired();
}

/** Retired: refuses. See RETIRED_MESSAGE. */
export async function installComplete(..._args: unknown[]): Promise<never> {
  throw retired();
}

/** Retired: nothing is held, so there is nothing to clear. */
export function uninstall(): void {}

/** Retired: refuses. At runtime the gateway verifies webhook signatures. */
export async function verifyWebflowSignature(..._args: unknown[]): Promise<never> {
  throw retired();
}

/** Retired: refuses. At runtime the gateway verifies webhook signatures. */
export async function handleWebhook(..._args: unknown[]): Promise<never> {
  throw retired();
}
