# Webflow

The Webflow extension receives Webflow form-submission webhooks and stores each submission as a row in the project table `webflow_form_submissions`, once per Webflow event id. It connects to Webflow by webhook only: Webflow calls the project, and the extension makes no call to Webflow.

## Contents

1. [Quick start](#1-quick-start)
2. [What it does and does not do](#2-what-it-does-and-does-not-do)
3. [Requirements](#3-requirements)
4. [Install and configure](#4-install-and-configure)
5. [Troubleshooting](#5-troubleshooting)
6. [What it stores and where it sends data](#6-what-it-stores-and-where-it-sends-data)
7. [Limits](#7-limits)
8. [Placeholders](#8-placeholders)
9. [Where to go next](#9-where-to-go-next)

## 1. Quick start

1. Install the extension in a project ([Install and configure](#4-install-and-configure)).
2. Enter the webhook signing secret for the path `/webflow` in the Console, and the same value in the Webflow webhook.
3. Create a Webflow webhook for form submissions that targets the ingress path `/webflow` on your project's gateway.

Submit the form on the Webflow site. A row appears in `webflow_form_submissions` with the submission's `event_id`, `site_id`, `form_id`, `form_name`, `submitted_at`, `submitter_email` and `data`. The extension has no function you call; it runs when a delivery arrives. [usage-guide.md](usage-guide.md) walks through each step.

To send a signed test delivery yourself:

Illustrative: shows the shape of the call. Replace the placeholders for your project.

`snippets/illustrative/form-submission-delivery.sh`

```sh
# Send one signed form-submission delivery to the ingress path /webflow, as Webflow does.
# Reads the signing secret from WEBHOOK_SIGNING_SECRET, the value set for the path in the Console.
: "${WEBHOOK_SIGNING_SECRET:?Set WEBHOOK_SIGNING_SECRET.}"

body='{"triggerType":"form_submission","_id":"<webflow-event-id>","payload":{"siteId":"<webflow-site-id>","formId":"<webflow-form-id>","name":"Contact","submittedAt":"2026-01-01T08:00:00.000Z","data":{"email":"<visitor-email>","message":"<message-text>"}}}'

# HMAC-SHA256 over "<x-webflow-timestamp>:<raw body>", hex. The gateway applies a 5 minute window.
timestamp="$(date +%s)"
signature="$(printf '%s' "$timestamp:$body" | openssl dgst -sha256 -hmac "$WEBHOOK_SIGNING_SECRET" | awk '{print $NF}')"

curl -i -X POST "<webhook-url>" \
  -H "Content-Type: application/json" \
  -H "x-webflow-timestamp: $timestamp" \
  -H "x-webflow-signature: $signature" \
  --data-binary "$body"
```

The body and the row stored for it are in [form-submission-body.ts](snippets/illustrative/form-submission-body.ts).

## 2. What it does and does not do

It does:

- Accept `POST` deliveries on the webhook ingress path `/webflow`, declared with signature scheme `webflow-hmac-sha256` and signature header `x-webflow-signature`. The gateway verifies the signature before the extension sees the body.
- Store a delivery whose body has `triggerType` equal to `form_submission` as one row in `webflow_form_submissions`.
- Key the row on the Webflow event id (the body's `_id`, or `id`). When the body carries neither, it keys the row on the gateway's delivery id.
- Update the existing row when a delivery arrives with an event id already stored. The table holds one row per event id.
- Acknowledge a delivery of any other `triggerType` and store nothing.
- Refuse a body that is not a JSON object with HTTP status `400`.

It does not:

- Create, update or publish Webflow CMS items. No route, function or schedule exposes a CMS operation. The package holds `createCmsItem` and `publishItems`; they are not registered anywhere a caller can reach, and their sender refuses every call with `WEBFLOW_CREDENTIAL_BROKER_UNAVAILABLE` without making a request.
- Connect through Webflow OAuth. The extension declares no `requires` entry, holds no client secret, no access token and no webhook secret, and registers no `/install`, `/uninstall` or `/oauth/complete` handler.
- Store anything for `site_publish`, `ecommerce_new_order`, `ecommerce_inventory_changed` or any other trigger type. Those deliveries are acknowledged and dropped.
- Fire a workflow, notify a channel or call a CRM. Storing the row is the whole action. Nothing reads the row inside the extension.
- Rotate or refresh any Webflow credential.
- Support several Webflow sites with separate settings. A row records the `site_id` the delivery carries; the extension has no per-site configuration.
- Set `processed_at`. The column stays `NULL`.
- Write audit events. The extension writes none.
- Register any `/api/webflow` route handler. `openapi.yaml` lists paths for install, sync and CMS operations; the extension registers a handler for the webhook path only.

## 3. Requirements

| Need | Detail |
|---|---|
| Project | A project with the extension installed. |
| Webflow site | A Webflow site with a form, and a webhook on that site for form submissions that posts to the extension's ingress path `/webflow`. |
| Signing secret | The per-path webhook signing secret the operator sets for the path `/webflow` on the gateway. Webflow signs with the same value. The extension never reads it. |
| Permissions | `tables.write` on its own tables (`_self`) and `webhooks.subscribe` for `webflow.form.submitted`. The manifest declares them. |
| Runtime | One sandbox function, `receive_webhook`, on the `bun` runtime. Extension version `1.1.2`. |
| Vault | No Vault secret. The extension declares none. |

## 4. Install and configure

The extension has no settings. It declares no configuration field, no feature flag and no environment variable. Two things are set outside it:

| What | Where | Effect |
|---|---|---|
| Webhook signing secret for the path `/webflow` | The operator, on the gateway | The gateway rejects a delivery whose `x-webflow-signature` does not verify under this secret. Required: without it the gateway has nothing to verify against. |
| Webhook destination and trigger | Webflow, on the site | Webflow sends the events you choose to the ingress path. Only `form_submission` is stored. |

The ingress entry the extension declares:

| Field | Value |
|---|---|
| `path` | `/webflow` |
| `signature_scheme` | `webflow-hmac-sha256` |
| `signature_header` | `x-webflow-signature` |
| `enabled` | `true` |

The manifest records the scheme as HMAC-SHA256 over `<x-webflow-timestamp header>:<raw body>` with a 5 minute window, checked by the gateway. The extension does not repeat the check.

## 5. Troubleshooting

| You see | Cause | Fix |
|---|---|---|
| No row after a submission, and the delivery never reaches the extension | The signature did not verify at the gateway (the gateway lists `K9O_WEBHOOK_SIGNATURE_INVALID`) | Set the same signing secret on the gateway path `/webflow` and in Webflow. Check the delivery carries `x-webflow-signature`. |
| No row, delivery accepted | The body's `triggerType` is not `form_submission` | Subscribe the webhook to form submissions. Other trigger types are dropped. |
| Delivery answered `400`, message `webflow webhook refused: invalid JSON body` | The body is not valid JSON, or is JSON that is not an object (an array, `null`, a number or a string) | Send the Webflow JSON object body unchanged. Do not retry; the same body fails again. |
| Two submissions produce one row | Both carry the same `_id` (or `id`), so the second updates the first | Check the event ids in the bodies. Each Webflow event has its own. |
| A row's `event_id` is not a Webflow id | The body had no `_id` and no `id`, so the row is keyed on the gateway delivery id | Check that Webflow sends `_id`. |
| `site_id`, `form_id` or `form_name` is an empty string | The body's `payload` lacks `siteId`, `formId` (or `formElementId`) or `name` | Check the Webflow body. The extension stores an empty string for a missing id or name. |
| `submitted_at` equals `received_at` | `payload.submittedAt` is missing or not a parseable time | Send an ISO 8601 timestamp. |
| `processed_at` is always `NULL` | The extension never sets it | Mark processed rows with your own process, if you need that. |
| No Webflow CMS item appears after a workflow runs | The extension has no CMS operation a workflow can call | Call the Webflow API from another extension or service. |
| `data` is `NULL` | No field of the submission holds an email address | Collect an email in the form if you need the field values |

## 6. What it stores and where it sends data

**Tables.** The migration `20260516000001_init` creates one table in the project:

| Table | Written by the extension | Holds |
|---|---|---|
| `webflow_form_submissions` | Yes | One row per Webflow form-submission event: ids, form name, submission time, submitter email, the form fields as JSON, receipt time. |

The submitter email is taken from the first field whose name contains "email" and holds an address, else from any field holding an address; it is stored trimmed and lower-cased and is the subject by which the platform erases a person's data. A submission with no email stores `data` as `NULL`. Otherwise the form fields in `data` are stored as received, including any personal data the visitor typed. The extension sets no retention period and deletes no row. Delete rows with your own process when your policy requires it. The down migration drops the table.

**Outbound.** The extension makes no outbound call. It has no host to allow-list. Its only effect is a table write inside the project.

**Secrets.** No secret is read, stored or logged by the extension.

## 7. Limits

| Limit | Value |
|---|---|
| Ingress paths | 1 (`/webflow`) |
| Rows per Webflow event id | 1 |
| Body size, rate limit, timeout | The extension sets none. |
| Retries of a refused body | None. A `400` is not retried by the gateway. |
| Delivery guarantee | At least once. The upsert on `event_id` makes a redelivery update the same row. |

## 8. Placeholders

| Placeholder | Stands for |
|---|---|
| `<gateway-url>` | The base address of your project's gateway. |
| `<project-slug>` | The slug of the project the extension is installed in. |
| `<webflow-event-id>` | The event id Webflow puts in the body as `_id`. |
| `<webflow-site-id>` | The Webflow site id in the body's `payload.siteId`. |
| `<webflow-form-id>` | The Webflow form id in the body's `payload.formId`. |
| `<visitor-email>`, `<message-text>` | Field values a visitor entered. |
| `<gateway-delivery-id>` | The id the gateway assigns to one delivery. |
| `<webhook-url>` | The address your gateway serves for the webhook path `/webflow` |
| `WEBHOOK_SIGNING_SECRET` | Environment variable holding the signing secret of the path |

## 9. Where to go next

- [usage-guide.md](usage-guide.md): receive a submission, follow the data from Webflow to the table, handle redeliveries, rotate the signing secret, remove the data.
- [api-reference.md](api-reference.md): the route, the tables, the permissions, the errors.
