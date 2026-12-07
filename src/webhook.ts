/**
 * k9o-webflow: pure webhook normaliser.
 *
 * Signature verification is NOT done here: the gateway verifies at runtime.
 * This module only classifies and normalises an already-verified raw body.
 */

export type FormSubmissionEvent = {
  eventId: string;
  siteId: string;
  formId: string;
  formName: string;
  submittedAtMs: number;
  data: Record<string, string>;
};

export type WebhookNormalised =
  | { accepted: true; eventType: "form_submission"; event: FormSubmissionEvent }
  | { accepted: true; eventType: "unknown"; triggerType: string }
  | { accepted: false; reason: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The submitter's email from the submitted form data, or null. Prefers a field whose name looks like an email (email, e-mail,
 * "Work Email", case-insensitive) whose value is an email address; otherwise the first value, in field order, that is one.
 */
export function extractSubmitterEmail(data: Record<string, unknown>): string | null {
  const entries = Object.entries(data).filter((e): e is [string, string] => typeof e[1] === "string");
  const isEmail = (v: string) => EMAIL_RE.test(v.trim());
  const named = entries.find(([k, v]) => /e[-_ ]?mail/i.test(k) && isEmail(v));
  if (named) return named[1].trim();
  const any = entries.find(([, v]) => isEmail(v));
  return any ? any[1].trim() : null;
}

export function normaliseFormSubmission(raw: Record<string, unknown>): FormSubmissionEvent {
  const payload = (raw["payload"] as Record<string, unknown> | undefined) ?? raw;
  const data = (payload["data"] as Record<string, string> | undefined) ?? {};
  return {
    eventId: String(raw["_id"] ?? raw["id"] ?? ""),
    siteId: String(payload["siteId"] ?? ""),
    formId: String(payload["formId"] ?? payload["formElementId"] ?? ""),
    formName: String(payload["name"] ?? ""),
    submittedAtMs: payload["submittedAt"] ? new Date(String(payload["submittedAt"])).getTime() : Date.now(),
    data,
  };
}

/** Classify + normalise a raw webhook body. Pure: no verification, no I/O. */
export function normaliseWebhookBody(rawBody: string): WebhookNormalised {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { accepted: false, reason: "invalid JSON body" };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { accepted: false, reason: "invalid JSON body" };
  }
  const triggerType = String(parsed["triggerType"] ?? "");
  if (triggerType === "form_submission") {
    return { accepted: true, eventType: "form_submission", event: normaliseFormSubmission(parsed) };
  }
  return { accepted: true, eventType: "unknown", triggerType };
}
