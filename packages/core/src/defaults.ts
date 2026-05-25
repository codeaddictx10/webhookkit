import { createHmac, timingSafeEqual } from "node:crypto";
import type { JsonObject } from "@webhookkit/webhook-types";
import type {
  EnqueueWebhookJobResult,
  SignatureValidationInput,
  StoredWebhookCall,
  StoredWebhookError,
  WebhookHooks,
  WebhookProfile,
  WebhookJobPayload,
  WebhookJobRunner,
  WebhookQueueDefinition,
  WebhookQueueDriver,
  WebhookRequestInput,
  WebhookResponse,
  WebhookResponseBuilder,
} from "./types.js";

export class HmacSha256SignatureValidator {
  isValid(input: SignatureValidationInput): boolean {
    const { signatureHeader, rawBody, source } = input;

    if (!signatureHeader) {
      return false;
    }

    const expected = createHmac("sha256", source.signingSecret).update(rawBody).digest("hex");
    const normalized = signatureHeader.startsWith("sha256=")
      ? signatureHeader.slice("sha256=".length)
      : signatureHeader;

    const actualBuffer = Buffer.from(normalized, "hex");
    const expectedBuffer = Buffer.from(expected, "hex");

    if (actualBuffer.length !== expectedBuffer.length) {
      return false;
    }

    return timingSafeEqual(actualBuffer, expectedBuffer);
  }
}

export class ProcessEverythingWebhookProfile implements WebhookProfile {
  shouldProcess(): boolean {
    return true;
  }
}

export class DefaultWebhookResponseBuilder implements WebhookResponseBuilder {
  accepted(): WebhookResponse {
    return {
      status: 200,
      body: "accepted",
    };
  }

  ignored(): WebhookResponse {
    return {
      status: 200,
      body: "ignored",
    };
  }

  invalidSignature(): WebhookResponse {
    return {
      status: 401,
      body: "invalid signature",
    };
  }

  methodNotAllowed(_request: WebhookRequestInput, source: { allowedMethods: string[] }): WebhookResponse {
    return {
      status: 405,
      headers: {
        Allow: source.allowedMethods.join(", "),
      },
      body: "method not allowed",
    };
  }

  internalError(): WebhookResponse {
    return {
      status: 500,
      body: "internal error",
    };
  }
}

async function invokeHook(hooks: WebhookHooks | undefined, key: keyof WebhookHooks, ...args: unknown[]): Promise<void> {
  const hook = hooks?.[key] as ((...values: unknown[]) => unknown) | undefined;
  if (!hook) {
    return;
  }

  await hook(...args);
}

export class AsyncWebhookQueueDriver implements WebhookQueueDriver {
  constructor(private readonly runner: WebhookJobRunner) {}

  async enqueue(payload: WebhookJobPayload): Promise<EnqueueWebhookJobResult> {
    queueMicrotask(async () => {
      try {
        await this.runner.run(payload);
      } catch {
        // Processing failure is already persisted and emitted by the core job runner.
      }
    });

    return {
      accepted: true,
      mode: "async",
    };
  }
}

export class SyncWebhookQueueDriver implements WebhookQueueDriver {
  constructor(private readonly runner: WebhookJobRunner) {}

  async enqueue(payload: WebhookJobPayload): Promise<EnqueueWebhookJobResult> {
    await this.runner.run(payload);
    return {
      accepted: true,
      mode: "sync",
    };
  }
}

export function resolveQueueDriver(
  queue: WebhookQueueDefinition | WebhookQueueDriver | undefined,
  runner: WebhookJobRunner,
): WebhookQueueDriver {
  if (!queue) {
    return new AsyncWebhookQueueDriver(runner);
  }

  if ("enqueue" in queue && typeof queue.enqueue === "function") {
    return queue;
  }

  const driver = ("driver" in queue ? queue.driver : undefined) ?? "async";
  if (driver === "sync") {
    return new SyncWebhookQueueDriver(runner);
  }

  if (driver === "async") {
    return new AsyncWebhookQueueDriver(runner);
  }

  return driver;
}

export function serializeError(error: unknown): StoredWebhookError {
  if (error instanceof Error) {
    return {
      message: error.message,
      stack: error.stack,
      code: "ERR_PROCESSING_FAILED",
    };
  }

  return {
    message: typeof error === "string" ? error : "Unknown webhook processing error",
    code: "ERR_PROCESSING_FAILED",
  };
}

export class InMemoryWebhookStore {
  private readonly items = new Map<string, StoredWebhookCall>();

  async create(call: StoredWebhookCall): Promise<StoredWebhookCall>;
  async create(call: {
    source: string;
    url?: string;
    method: string;
    headers: JsonObject;
    rawBody: string;
    rawBodyEncoding: "utf8" | "base64";
    parsedBody?: unknown;
    signatureHeader?: string;
    status: StoredWebhookCall["status"];
    attemptCount?: number;
    meta?: JsonObject;
  }): Promise<StoredWebhookCall>;
  async create(call: {
    source: string;
    url?: string;
    method: string;
    headers: JsonObject;
    rawBody: string;
    rawBodyEncoding: "utf8" | "base64";
    parsedBody?: unknown;
    signatureHeader?: string;
    status: StoredWebhookCall["status"];
    attemptCount?: number;
    meta?: JsonObject;
  }): Promise<StoredWebhookCall> {
    const id = `wh_${this.items.size + 1}`;
    const item: StoredWebhookCall = {
      ...call,
      parsedBody: call.parsedBody as StoredWebhookCall["parsedBody"],
      id,
      attemptCount: call.attemptCount ?? 0,
      receivedAt: new Date(),
    };
    this.items.set(id, item);
    return item;
  }

  async markQueued(id: string, meta?: JsonObject): Promise<void> {
    const item = this.mustGet(id);
    item.status = "queued";
    item.meta = {
      ...(item.meta ?? {}),
      ...(meta ?? {}),
    };
  }

  async markProcessed(id: string, meta?: JsonObject): Promise<void> {
    const item = this.mustGet(id);
    item.status = "processed";
    item.processedAt = new Date();
    const attempt = readAttemptMeta(meta);
    if (attempt !== undefined) {
      item.attemptCount = attempt;
    }
    item.meta = {
      ...(item.meta ?? {}),
      ...(meta ?? {}),
    };
  }

  async markFailed(id: string, error: StoredWebhookError): Promise<void> {
    const item = this.mustGet(id);
    item.status = "failed";
    item.failedAt = new Date();
    const attempt = readAttemptMeta(error.meta);
    if (attempt !== undefined) {
      item.attemptCount = attempt;
    }
    item.errorMessage = error.message;
    item.errorStack = error.stack;
  }

  async findById(id: string): Promise<StoredWebhookCall | null> {
    return this.items.get(id) ?? null;
  }

  async prune(input: { olderThan: Date; source?: string }): Promise<number> {
    let removed = 0;
    for (const [id, item] of this.items.entries()) {
      if (item.receivedAt >= input.olderThan) {
        continue;
      }

      if (input.source && item.source !== input.source) {
        continue;
      }

      this.items.delete(id);
      removed += 1;
    }

    return removed;
  }

  list(): StoredWebhookCall[] {
    return Array.from(this.items.values());
  }

  private mustGet(id: string): StoredWebhookCall {
    const item = this.items.get(id);
    if (!item) {
      throw new Error(`Webhook call "${id}" was not found.`);
    }

    return item;
  }
}

export function createInMemoryWebhookStore(): InMemoryWebhookStore {
  return new InMemoryWebhookStore();
}

function readAttemptMeta(meta: JsonObject | undefined): number | undefined {
  const attempt = meta?.attempt;
  return typeof attempt === "number" ? attempt : undefined;
}
