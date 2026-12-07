/**
 * k9o-webflow: Webflow CMS connector, NOT INSTALLABLE in this version.
 *
 * RETIRED: an extension holds no client secret,
 * webhook secret or OAuth token, so install (OAuth code exchange, token
 * storage) and incoming-webhook handling are retired until the platform's
 * credential service exists. The outbound CMS operations (createCmsItem,
 * publishItems) are implemented behind the authenticated-send seam in
 * src/outbound.ts and refuse with WEBFLOW_CREDENTIAL_BROKER_UNAVAILABLE.
 *
 * PENDING platform support: no `requires` entry is declared because the OAuth
 * provider registry holds only `salesforce`. Intended declaration once a
 * `webflow` provider exists:
 *   requires: [{ role: "webflow-api", shape: "oauth2_authorization_code",
 *                provider: "webflow" }]
 *   - role:      webflow-api (the role src/outbound.ts sends under)
 *   - grant:     OAuth 2.0 authorization code; the token exchange needs the
 *                client secret, so the platform must hold it
 *   - scopes the code used: cms:read cms:write forms:read sites:read
 *                (space-separated; authorize URL https://webflow.com/oauth/authorize)
 *   - token use: `Authorization: Bearer <access token>` on api.webflow.com;
 *                the destination host is bound by the install, never named by
 *                the extension (requests are path-relative, `/v2/...`)
 *   - operations that need it: createCmsItem
 *                (POST /v2/collections/{id}/items), publishItems
 *                (POST /v2/collections/{id}/items/publish)
 *   - inbound: the form_submission webhook signature (HMAC-SHA256 over
 *                `${x-webflow-timestamp}:${rawBody}`, header
 *                x-webflow-signature, 5 minute window) is to be verified by the
 *                gateway and delivered to the sandbox function `receive_webhook`
 *                (src/background.ts); no `hooks` are declared.
 *
 * Pattern B: OAuth-2 + webhook + bidirectional CMS sync (target design).
 *
 * Schema (declared tables and migrations only; no code in this version writes
 * to them):
 *   - webflow_form_submissions
 */

import type { Manifest } from "@k9o/extension-manifest";
import { MANIFEST_VERSION_V2_LAUNCH } from "@k9o/extension-manifest";

type ListingExtension = {
  listing: {
    tagline: string;
    summary: string;
    description: string;
    app_icon_url?: string;
    banner_url?: string;
    preview_urls?: readonly string[];
    categories_secondary: readonly string[];
    keywords: readonly string[];
    // app_icon_url, banner_url and preview_urls are not declared: the validator requires an https:// URL and the
    // `/brand/extensions/webflow/...` paths are not one. Declare them with the real asset host once it exists.
  };
};

export const manifest: Manifest & ListingExtension = {
  manifest_version: MANIFEST_VERSION_V2_LAUNCH,
  slug: "webflow",
  name: "Webflow",
  version: "1.1.2",
  publisher: {
    name: "Kilimanjaro",
    url: "https://kilimanjaro.dev"
  },
  description:
    "Webflow form-submission webhooks.",
  permissions: [
    { domain: "webhooks", action: "subscribe", qualifier: ["webflow.form.submitted"] },
    { domain: "tables", action: "write", qualifier: "_self" },
  ],
  surfaces: {
    console: null,
    runtime_api: { spec: "./openapi.yaml", function: "receive_webhook" },
    background_logic: {
      runtime_tier: "wasm",
      functions: [
        {
          name: "receive_webhook",
          runtime: "bun",
          tier: "sandbox",
          entry_point: "src/background.ts",
          description: "Receives the gateway-verified Webflow form-submission webhook and stores it in webflow_form_submissions.",
        },
      ],
    },
  },
  // The signature (HMAC-SHA256 over `${x-webflow-timestamp}:${rawBody}`, header x-webflow-signature, 5 minute window) is verified
  // by the gateway against the per-path secret the operator sets; no secret is named here.
  webhook_ingress: [
    {
      path: "/webflow",
      signature_scheme: "webflow-hmac-sha256",
      signature_header: "x-webflow-signature",
      enabled: true,
    },
  ],
  schema: {
    tables: ["webflow_form_submissions"],
    migrations: "./migrations/",
  },
  // Keyed by the submitter's email (contact), extracted from the form data at write time; with no email the row keeps only the form id and time (data NULL).
  personal_data: [
    {
      table: "webflow_form_submissions",
      subject_kind: "contact",
      subject_column: "submitter_email",
      columns: [
        { name: "submitter_email", class: "contact" },
        { name: "data", class: "content" },
      ],
    },
  ],
  attribution: {
    built_by: "Kilimanjaro",
    function_category: "content-search-storage",
  },
  listing: {
    tagline: "Webflow form submissions.",
    documentation_url: "https://github.com/k9o-community/k9o-webflow/docs/",
    summary: "Webflow form submissions.",
    description: [
      "**Connect Webflow to Kilimanjaro**",
      "",
      "- **Form submission webhooks**",
      "- **HMAC-SHA256-Hex with timestamp verification** (5-minute replay window) on webhooks",
    ].join("\n"),

    categories_secondary: ["cms", "marketing", "webflow"],
    keywords: ["webflow", "cms", "forms", "marketing", "content", "no-code"],
  },
};
