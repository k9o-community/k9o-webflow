/**
 * The packaged sandbox function for webflow: one invoke server serving the verified Webflow webhook.
 * `bun run build:function` bundles it to dist/function/background.js. The callback client is built per frame from the dispatch
 * context; the registry client is built from an inert boot context and does no I/O.
 */
import { createExtensionClient, startInvokeServer } from "@k9o/extension-runtime";
import { registerReceiver } from "./receive.ts";

const registry = createExtensionClient({
  context: { pluginToken: "boot-inert", baseUrl: "http://127.0.0.1:0", projectId: "boot", projectSlug: "boot" },
});

registerReceiver(registry.webhookIngress, (ctx) => createExtensionClient({ context: ctx.client }).tables);

startInvokeServer(registry.functions, { bff: registry.bff, hooks: registry.hooks, webhookIngress: registry.webhookIngress });
