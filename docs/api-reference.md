# Webflow API reference

Everything the Webflow extension exposes. Checked against `manifest.ts`, `src/receive.ts`, `src/webhook.ts`, `migrations/20260516000001_init.up.sql` and the tests in `test/`. Extension version `1.1.2`.

## Contents

1. Functions
2. Routes and webhooks
3. Tables
4. Schedules
5. Settings
6. Events the extension writes
7. Errors

## 1. Functions

The extension declares one function.

### `receive_webhook`

Runs the handler for the ingress path `/webflow`. It is not called directly; the gateway invokes it for each verified delivery.

| | |
|---|---|
| Called by | the gateway, once per verified delivery |
| Needs | `tables.write` on `_self`; acts in the project the delivery targets |
| Idempotent | yes (key: Webflow event id, kept for as long as the row exists) |
| Limits | none set by the extension |
| Tier and runtime | `sandbox`, `bun` |

Input and output are those of the webhook entry in section 2. The extension registers no other function, no backend-for-frontend route and no hook.

## 2. Routes and webhooks

### `POST /webflow` (webhook ingress)

Receives a Webflow event and stores a form submission.

| | |
|---|---|
| Called by | Webflow, through the gateway |
| Needs | a delivery signed under the secret set for the path `/webflow` |
| Idempotent | yes (key: `_id`, else `id`, else the gateway delivery id) |
| Limits | one ingress path |

Manifest entry:

| Field | Value |
|---|---|
| `path` | `/webflow` |
| `signature_scheme` | `webflow-hmac-sha256` |
| `signature_header` | `x-webflow-signature` |
| `enabled` | `true` |

The gateway verifies the signature before the handler runs. The manifest records the scheme as HMAC-SHA256 over `<x-webflow-timestamp header>:<raw body>` with a 5 minute window. The handler receives the raw body and the delivery id.

**Input** (JSON object body)

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `triggerType` | string | yes for storage | `""` | `form_submission` is stored. Any other value is acknowledged and not stored. |
| `_id` | string | no | none | Event id. Read first. |
| `id` | string | no | none | Event id. Read when `_id` is absent. |
| `payload` | object | no | the body itself | When absent or `null`, the fields below are read from the top level of the body. |
| `payload.siteId` | string | no | `""` | Stored as `site_id`. |
| `payload.formId` | string | no | `payload.formElementId`, else `""` | Stored as `form_id`. |
| `payload.name` | string | no | `""` | Stored as `form_name`. |
| `payload.submittedAt` | string, ISO 8601 timestamp | no | receipt time | Stored as `submitted_at`. An unparseable value is stored as the receipt time. |
| `payload.data` | object of string values | no | `{}` | The form fields. Stored as received when one holds an email address; otherwise `data` is `NULL`. |

Every id and name is converted to a string. A body that is not valid JSON, or is JSON that is not an object (an array, `null`, a number, a string), is refused.

**Output** (the handler's return value)

| Field | Type | Notes |
|---|---|---|
| `stored` | boolean | `true` for a stored submission, `false` for another trigger type. |
| `eventType` | string | `form_submission`, or `unknown` for any other trigger type. |
| `eventId` | string | The key the row was written under. Present only when `stored` is `true`. |

The write is an upsert on `event_id`. On conflict it updates `site_id`, `form_id`, `form_name`, `submitted_at`, `submitter_email` and `data`. It leaves `id` and `received_at` as first written.

**Errors**

| Code | Status | When | What to do |
|---|---|---|---|
| none (message `webflow webhook refused: invalid JSON body`) | `400` | The body is not valid JSON, or is not a JSON object | Send the JSON object Webflow produced. The gateway does not retry a `400`. |
| `K9O_WEBHOOK_SIGNATURE_INVALID` | set by the gateway | The signature did not verify; the handler does not run | Set the same secret on the gateway path and in Webflow. |

**Example**: `snippets/illustrative/form-submission-body.ts` (the body and the stored row), `snippets/illustrative/form-submission-delivery.sh` (a signed test delivery).

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// The body of a Webflow form-submission delivery and the row the extension stores for it.
// Webflow sends the body; the extension never sends it. This file shows the mapping only.
// The gateway verifies the signature before the extension reads the body.

type FormSubmissionBody = {
  triggerType: "form_submission";
  _id?: string; // top-level event id; the extension also reads a top-level `id`
  payload: {
    siteId?: string;
    formId?: string; // the extension falls back to `formElementId`
    name?: string; // stored as form_name
    submittedAt?: string; // ISO 8601 timestamp
    data?: Record<string, string>; // the form fields, stored when one holds an email address
  };
};

const body: FormSubmissionBody = {
  triggerType: "form_submission",
  _id: "<webflow-event-id>",
  payload: {
    siteId: "<webflow-site-id>",
    formId: "<webflow-form-id>",
    name: "Contact",
    submittedAt: "2026-01-01T08:00:00.000Z",
    data: { email: "<visitor-email>", message: "<message-text>" },
  },
};

// The row written to webflow_form_submissions. `deliveryId` is the gateway's id for this delivery.
function expectedRow(deliveryId: string, receivedAt: Date) {
  const submitted = body.payload.submittedAt ? new Date(body.payload.submittedAt) : receivedAt;
  // The example form has an `email` field. The extension looks through the form fields for the address.
  const submitterEmail = body.payload.data?.["email"]?.trim().toLowerCase() ?? null;
  return {
    event_id: body._id && body._id !== "" ? body._id : deliveryId,
    site_id: body.payload.siteId ?? "",
    form_id: body.payload.formId ?? "",
    form_name: body.payload.name ?? "",
    // An unparseable submittedAt is stored as the receipt time.
    submitted_at: (Number.isFinite(submitted.getTime()) ? submitted : receivedAt).toISOString(),
    submitter_email: submitterEmail,
    // With no email address in the form fields, data is stored as NULL.
    data: submitterEmail === null ? null : JSON.stringify(body.payload.data ?? {}),
    received_at: receivedAt.toISOString(),
  };
}

console.log(expectedRow("<gateway-delivery-id>", new Date()));
```

The extension registers a handler for no other path. `openapi.yaml` also lists `/install`, `/uninstall`, `/oauth/complete`, `/sync/status`, `/cms/collections` and the two `/cms/collections/{collection_id}/items` operations; the extension registers no handler for them.

## 3. Tables

Created by migration `20260516000001_init`. The manifest grants the extension `tables.write` on `_self`. Retention: the extension deletes no row. A read page size is not set by the extension.

### `webflow_form_submissions`

One row per Webflow form-submission event. Written by `receive_webhook`.

| Column | Type | Nullable | Default | Meaning |
|---|---|---|---|---|
| `id` | `BIGSERIAL` | no | sequence | Primary key. |
| `event_id` | `TEXT` | no | none | Webflow event id, or the gateway delivery id. Unique. |
| `site_id` | `TEXT` | no | none | Webflow site id; `""` when absent. |
| `form_id` | `TEXT` | no | none | Webflow form id; `""` when absent. |
| `form_name` | `TEXT` | no | none | Form name; `""` when absent. |
| `submitted_at` | `TIMESTAMPTZ` | no | none | Submission time, or receipt time. |
| `submitter_email` | `TEXT` | yes | none | The submitter's address from the form fields, trimmed and lower-cased. |
| `data` | `JSONB` | yes | none | The form fields; `NULL` when no field holds an email address. |
| `received_at` | `TIMESTAMPTZ` | no | `NOW()` | Set by the extension to the time of the first delivery of the event; unchanged by later deliveries. |
| `processed_at` | `TIMESTAMPTZ` | yes | none | Never set by the extension. |

Indexes: primary key on `id`; unique on `event_id`; `idx_webflow_form_subs_form` on `form_id`; `idx_webflow_form_subs_unprocessed` on `received_at` where `processed_at IS NULL`.

The down migration `20260516000001_init.down.sql` drops `webflow_form_submissions`.

## 4. Schedules

None. The extension declares no schedule.

## 5. Settings

None. The extension declares no setting and no feature flag. The webhook signing secret is set for the path `/webflow` on the gateway and is not an extension setting.

Permissions the manifest declares:

| Domain | Action | Qualifier |
|---|---|---|
| `webhooks` | `subscribe` | `webflow.form.submitted` |
| `tables` | `write` | `_self` |

The extension declares no `requires` entry, so it names no credential role and no Vault secret.

## 6. Events the extension writes

None. The extension writes no audit event.

## 7. Errors

The extension returns one error to a caller.

| Code | Status | Reason | Retry can succeed |
|---|---|---|---|
| none (message `webflow webhook refused: invalid JSON body`) | `400` | The only reason is `invalid JSON body`: the body does not parse as JSON, or parses to something other than an object. | No. The same body fails again. |

The gateway rejects a delivery whose signature does not verify before the handler runs; `openapi.yaml` lists `K9O_WEBHOOK_SIGNATURE_INVALID` for that case.

The package defines the codes `WEBFLOW_VALIDATION_ERROR`, `WEBFLOW_AUTH_FAILED`, `WEBFLOW_NOT_FOUND`, `WEBFLOW_RATE_LIMITED`, `WEBFLOW_API_ERROR` and `WEBFLOW_CREDENTIAL_BROKER_UNAVAILABLE` for its CMS functions `createCmsItem` and `publishItems`. No route or function reaches those functions, so no caller receives these codes from the extension.
