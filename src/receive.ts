/**
 * Registers the verified Webflow webhook handler on the `webhookIngress` namespace. Split from src/background.ts, which starts a
 * server on import, so the handler can be driven in tests with a fake client.
 *
 * The gateway verifies the signature (`webflow-hmac-sha256`, with its timestamp window) before it enqueues the delivery and never
 * gives this code the secret. Delivery is at-least-once, so the write is idempotent: a form submission upserts on its Webflow event
 * id (the delivery id when the body carries none). Any other trigger type is acknowledged and not stored. A body that is not a JSON
 * object is refused with a 4xx, which the gateway does not retry.
 */
import { HookRejectedError, type ExtensionClient, type WebhookIngressNamespace } from "@k9o/extension-runtime";
import { extractSubmitterEmail, normaliseWebhookBody } from "./webhook.ts";

export const WEBHOOK_PATH = "/webflow";
export const FORM_SUBMISSIONS_TABLE = "webflow_form_submissions";

export type ReceiverTables = Pick<ExtensionClient["tables"], "upsert">;

export async function receiveWebflowEvent(delivery: { body: string; deliveryId: string }, tables: ReceiverTables, now: () => Date = () => new Date()): Promise<{ stored: boolean; eventType: string; eventId?: string }> {
  const out = normaliseWebhookBody(delivery.body);
  if (!out.accepted) throw new HookRejectedError(`webflow webhook refused: ${out.reason}`, 400);
  if (out.eventType !== "form_submission") return { stored: false, eventType: out.eventType };

  const e = out.event;
  const eventId = e.eventId !== "" ? e.eventId : delivery.deliveryId;
  const submitted = Number.isFinite(e.submittedAtMs) ? new Date(e.submittedAtMs) : now();
  const extracted = extractSubmitterEmail(e.data);
  // Stored trimmed and lower-cased so per-subject erasure matches by exact email.
  const submitterEmail = extracted === null ? null : extracted.trim().toLowerCase();
  await tables.upsert(
    FORM_SUBMISSIONS_TABLE,
    {
      event_id: eventId,
      site_id: e.siteId,
      form_id: e.formId,
      form_name: e.formName,
      submitted_at: submitted.toISOString(),
      // The submitter's email is the subject the platform erases by. A submission with no email keeps only the form id and the time:
      // `data` is stored NULL (never raw form data with no subject).
      submitter_email: submitterEmail,
      data: submitterEmail === null ? null : JSON.stringify(e.data),
      received_at: now().toISOString(),
    },
    { conflictTarget: ["event_id"], update: ["site_id", "form_id", "form_name", "submitted_at", "submitter_email", "data"] },
  );
  return { stored: true, eventType: out.eventType, eventId };
}

export function registerReceiver(webhookIngress: WebhookIngressNamespace, tablesFor: (ctx: { client: object }) => ReceiverTables): void {
  webhookIngress.handle(WEBHOOK_PATH, (delivery, ctx) => receiveWebflowEvent({ body: delivery.body, deliveryId: delivery.deliveryId }, tablesFor(ctx)));
}
