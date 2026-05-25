import type { ProcessWebhookInput, WebhookProcessor } from "@webhookkit/webhook-client";

export class GithubWebhookProcessor implements WebhookProcessor {
  async handle(input: ProcessWebhookInput): Promise<void> {
    console.log("processed github webhook", input.call.id, input.call.status);
  }
}

export function createGithubWebhookProcessor(): GithubWebhookProcessor {
  return new GithubWebhookProcessor();
}
