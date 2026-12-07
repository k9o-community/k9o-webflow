# Illustrative: shows the shape of the call. Replace the placeholders for your project.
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
