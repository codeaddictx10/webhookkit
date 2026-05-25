# Custom Queue Example

This example shows the intended shape for user-owned queue drivers.

The key rule is that the queue only receives a queue-safe payload:

```ts
type WebhookJobPayload = {
  callId: string;
  source: string;
  attempt: number;
};
```

Your queue driver publishes that payload to your own backend. Your worker then resolves the same webhook config and calls the core runner.

## Queue driver

```ts
import { defineWebhookConfig } from "@webhookkit/webhook-client";
import { store } from "./store.js";
import { publishWebhookJob } from "./queue.js";

export default defineWebhookConfig({
  sources: [
    {
      name: "github",
      signingSecret: process.env.GITHUB_WEBHOOK_SECRET ?? "",
      signatureHeaderName: "x-signature",
      store,
      queue: {
        async enqueue(payload) {
          await publishWebhookJob(payload);
          return {
            accepted: true,
            mode: "custom",
          };
        },
      },
      processor: {
        async handle(input) {
          console.log("processed", input.call.id);
        },
      },
    },
  ],
});
```

## Worker

```ts
import { createWebhookEngine, loadWebhookConfig } from "@webhookkit/webhook-client";
import { subscribeWebhookJobs } from "./queue.js";

const { config } = await loadWebhookConfig(process.cwd());
const engine = createWebhookEngine(config);

subscribeWebhookJobs(async (payload) => {
  await engine.runJob(payload);
});
```

That model works the same way in plain Node.js, Express, and NestJS because queue semantics stay in core.
