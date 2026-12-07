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
