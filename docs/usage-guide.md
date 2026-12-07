# Webflow usage guide

For integrators and operators. Each task starts from an installed extension and ends in a result you can check. Reference detail is in [api-reference.md](api-reference.md); an overview is in [README.md](README.md).

## Contents

1. Receive a form submission
2. Follow a submission from Webflow to the table
3. Handle redeliveries and missing ids
4. Rotate the webhook signing secret
5. Stop deliveries and remove the data

Placeholders: `<gateway-url>` is your project's gateway address, `<project-slug>` is the project slug, `<webflow-event-id>`, `<webflow-site-id>`, `<webflow-form-id>`, `<visitor-email>`, `<message-text>` and `<gateway-delivery-id>` stand for values in a delivery.

## 1. Receive a form submission

**Goal.** Store a Webflow form submission as a row in your project.

**Before you start.**

- The extension is installed in the project.
- You can set the webhook signing secret for the path `/webflow` in the Console, and you can edit webhooks on the Webflow site.
- The Webflow site has a form you can submit.

**Steps.**

1. Choose a signing secret. Generate it with your own tool and keep it out of source control and chat.
2. Enter it as the webhook signing secret for the path `/webflow` in the Console.
3. In Webflow, create a webhook for form submissions on the site. Set its destination to the address your gateway serves for the path `/webflow`, and enter the same secret as its signing secret.
4. Submit the form on the site.

Expected result: Webflow reports the delivery as accepted, and the project has one new row in `webflow_form_submissions`.

**Check.** Read the table `webflow_form_submissions`. The new row has `event_id` equal to the event id in the delivery, `form_name` equal to the form's name in Webflow, `submitter_email` holding the visitor's address and `data` holding the fields the visitor entered (a form with no email field stores `data` as `NULL`). `processed_at` is `NULL`.

**When it goes wrong.**

- No row and the delivery was refused: the signing secrets differ on the gateway and in Webflow. Set both to one value. See [README section 5](README.md#5-troubleshooting).
- No row and the delivery was accepted: the webhook trigger is not form submission. The extension acknowledges other trigger types and stores nothing.
- `400` with `webflow webhook refused: invalid JSON body`: the body is not a JSON object. Webflow sends one; a proxy that rewrites the body causes this.

**Next.** Task 2.

## 2. Follow a submission from Webflow to the table

**Goal.** Know which part of a delivery becomes which column, so you can query the table with confidence.

**Before you start.** Task 1 is done.

**What arrives.** Webflow posts a JSON object with `triggerType` equal to `form_submission`, an event id in `_id` (or `id`), and a `payload` object with `siteId`, `formId`, `name`, `submittedAt` and `data`. When the body has no `payload` object, the extension reads the same fields from the top level of the body.

**Where it is stored.** One row in `webflow_form_submissions`:

| Column | Comes from |
|---|---|
| `event_id` | `_id`, else `id`, else the gateway delivery id |
| `site_id` | `payload.siteId`; empty string when absent |
| `form_id` | `payload.formId`, else `payload.formElementId`; empty string when absent |
| `form_name` | `payload.name`; empty string when absent |
| `submitted_at` | `payload.submittedAt`; the receipt time when absent or unparseable |
| `submitter_email` | the first field whose name looks like an email and holds an address, else any field holding an address; trimmed and lower-cased |
| `data` | `payload.data`, as JSON text, when `submitter_email` is set; otherwise `NULL` |
| `received_at` | the time the extension handled the first delivery of this event |

**What leaves.** Nothing. The extension makes no outbound call and starts no workflow. Read the table from your own code, function or workflow to act on a row.

Illustrative: shows the shape of the call. Replace the placeholders for your project.

`snippets/illustrative/form-submission-body.ts`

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

**Check.** Compare a stored row with the delivery in Webflow's webhook log, column by column, using the table above.

**When it goes wrong.**

- `site_id` or `form_id` is an empty string: the body lacks those fields. The extension stores an empty string.
- `data` holds fewer fields than the form has: Webflow sent fewer. The extension stores `payload.data` as received, or `NULL` when no field holds an email address.

**Next.** Task 3.

## 3. Handle redeliveries and missing ids

**Goal.** Rely on one row per Webflow event when the same delivery arrives more than once.

**Before you start.** Task 1 is done.

The gateway delivers at least once, so one event can arrive twice. The extension upserts on `event_id`. A second delivery with the same event id updates the existing row's `site_id`, `form_id`, `form_name`, `submitted_at`, `submitter_email` and `data` and leaves `id` and `received_at` as first written. The table holds one row for the event.

**Steps.**

1. Resend a stored delivery from the Webflow webhook log.
2. Count the rows with that `event_id`.

**Check.** The count is 1. `received_at` is unchanged.

**When it goes wrong.**

- Two distinct submissions appear as one row: they carry the same `_id`. Compare the event ids in Webflow's log.
- A row's `event_id` is a gateway delivery id: the body had no `_id` and no `id`. A redelivery of that body updates the same row only when it carries the same delivery id; with a different delivery id it adds a second row. Make sure Webflow sends `_id`.

**Next.** Task 4.

## 4. Rotate the webhook signing secret

**Goal.** Replace the signing secret without losing submissions.

**Before you start.** You can edit the secret in the Console and in Webflow.

**Steps.**

1. Generate a new secret with your own tool.
2. Enter it as the signing secret for the path `/webflow` in the Console.
3. Enter the same value in the Webflow webhook.
4. Submit the form.

Deliveries signed with the old secret fail verification at the gateway from the moment step 2 completes, until Webflow uses the new value in step 3. Do both steps close together, and resend any delivery Webflow reports as refused in between.

**Check.** The submission from step 4 appears as a new row.

**When it goes wrong.** No new row: the two values differ. Re-enter both.

**Next.** Task 5.

## 5. Stop deliveries and remove the data

**Goal.** Stop storing submissions and delete what was stored.

**Steps.**

1. In Webflow, delete the webhook or change its trigger. Webflow stops sending to the path `/webflow`.
2. Delete rows you no longer need from `webflow_form_submissions` with your own process. The extension deletes no row.
3. To remove the table, run the down migration `20260516000001_init.down.sql`. It drops `webflow_form_submissions`.

**Check.** A new submission produces no row. After step 3 the table no longer exists.

**When it goes wrong.** Rows keep arriving: another Webflow webhook still points at the path. List the webhooks on each site.
