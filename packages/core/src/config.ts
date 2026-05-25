import type { WebhookConfig, WebhookQueueDefinition, WebhookSourceConfig } from "./types.js";
import {
  DefaultWebhookResponseBuilder,
  HmacSha256SignatureValidator,
  ProcessEverythingWebhookProfile,
} from "./defaults.js";
import type { ResolvedWebhookSourceConfig } from "./types.js";

export function defineWebhookConfig(config: WebhookConfig): WebhookConfig {
  return config;
}

export function defineWebhookSource(source: WebhookSourceConfig): WebhookSourceConfig {
  return source;
}

export function defineQueue(queue: WebhookQueueDefinition): WebhookQueueDefinition {
  return queue;
}

export function resolveWebhookSource(config: WebhookConfig, sourceName: string): ResolvedWebhookSourceConfig {
  const source = config.sources.find((entry) => entry.name === sourceName);
  if (!source) {
    throw new Error(`Webhook source "${sourceName}" is not defined.`);
  }

  return resolveSourceDefaults(config, source);
}

function resolveSourceDefaults(config: WebhookConfig, source: WebhookSourceConfig): ResolvedWebhookSourceConfig {
  return {
    ...source,
    signatureHeaderName: source.signatureHeaderName ?? "x-webhook-signature",
    signatureValidator: source.signatureValidator ?? new HmacSha256SignatureValidator(),
    webhookProfile: source.webhookProfile ?? new ProcessEverythingWebhookProfile(),
    responseBuilder: source.responseBuilder ?? new DefaultWebhookResponseBuilder(),
    allowedMethods: source.allowedMethods ?? ["POST"],
    queue: source.queue ?? defineQueue({ driver: "async" }),
    hooks: {
      ...(config.hooks ?? {}),
      ...(source.hooks ?? {}),
    },
  };
}
