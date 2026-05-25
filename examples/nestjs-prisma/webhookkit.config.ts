import { defineQueue, defineWebhookConfig } from "@webhookkit/webhook-client";
import { createPrismaWebhookStore } from "@webhookkit/webhook-client-prisma";
import { prisma } from "./src/lib/prisma.js";
import { createGithubWebhookProcessor } from "./src/webhookkit/processors/github.processor.js";

export default defineWebhookConfig({
  sources: [
    {
      name: "github",
      signingSecret: process.env.GITHUB_WEBHOOK_SECRET ?? "",
      signatureHeaderName: "x-signature",
      processor: createGithubWebhookProcessor(),
      store: createPrismaWebhookStore({ prisma }),
      queue: defineQueue({
        driver: "async",
      }),
      retentionDays: 30,
    },
  ],
});
