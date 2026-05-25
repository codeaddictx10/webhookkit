import { webhookExpressRoute } from "@webhookkit/webhook-client-express";
import webhookConfig from "../../webhookkit.config.js";

export function registerWebhookRoutes(app) {
  app.use(
    "/webhooks/github",
    webhookExpressRoute({
      config: webhookConfig,
      source: "github",
    }),
  );
}
