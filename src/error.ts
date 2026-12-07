/**
 * ExtensionError: typed error envelope.
 *
 * Extension-emitted errors carry a typed `WEBFLOW_*` code. Gateway-substrate
 * errors use the `K9O_*` prefix (the extension does not emit those).
 */

export class ExtensionError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message ?? code);
    this.name = "ExtensionError";
  }
}

export const WebflowErrorCode = {
  VALIDATION_ERROR: "WEBFLOW_VALIDATION_ERROR",
  AUTH_FAILED: "WEBFLOW_AUTH_FAILED",
  NOT_FOUND: "WEBFLOW_NOT_FOUND",
  RATE_LIMITED: "WEBFLOW_RATE_LIMITED",
  API_ERROR: "WEBFLOW_API_ERROR",
  CREDENTIAL_BROKER_UNAVAILABLE: "WEBFLOW_CREDENTIAL_BROKER_UNAVAILABLE",
} as const;
