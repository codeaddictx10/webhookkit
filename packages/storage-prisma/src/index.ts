import type {
  CreateWebhookCallInput,
  PruneWebhookCallsInput,
  StoredWebhookCall,
  StoredWebhookError,
  WebhookStore,
} from "@webhookkit/webhook-client";
import type { JsonObject } from "@webhookkit/webhook-types";

interface PrismaLikeDelegate<RecordShape> {
  create(args: { data: Record<string, unknown> }): Promise<RecordShape>;
  update(args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<RecordShape>;
  findUnique(args: { where: Record<string, unknown> }): Promise<RecordShape | null>;
  deleteMany(args: { where: Record<string, unknown> }): Promise<{ count: number }>;
}

export interface PrismaWebhookStoreOptions<RecordShape = Record<string, unknown>> {
  prisma: object;
  model?: string;
}

export function createPrismaWebhookStore<RecordShape = Record<string, unknown>>(
  options: PrismaWebhookStoreOptions<RecordShape>,
): WebhookStore {
  const client = options.prisma as Record<string, unknown>;
  const delegate = client[options.model ?? "webhookCall"] as PrismaLikeDelegate<RecordShape> | undefined;

  if (!delegate) {
    throw new Error(`Prisma model "${options.model ?? "webhookCall"}" was not found on the provided client.`);
  }

  return {
    async create(call: CreateWebhookCallInput): Promise<StoredWebhookCall> {
      const created = await delegate.create({
        data: {
          source: call.source,
          method: call.method,
          url: call.url,
          headers: call.headers,
          rawBody: call.rawBody,
          rawBodyEncoding: call.rawBodyEncoding,
          payload: call.parsedBody,
          signatureHeader: call.signatureHeader,
          status: call.status,
          attemptCount: call.attemptCount ?? 0,
          meta: call.meta,
        },
      });

      return mapRecord(created);
    },
    async markQueued(id: string, meta?: JsonObject): Promise<void> {
      await delegate.update({
        where: { id },
        data: {
          status: "queued",
          meta,
        },
      });
    },
    async markProcessed(id: string, meta?: JsonObject): Promise<void> {
      const attempt = readAttemptMeta(meta);
      await delegate.update({
        where: { id },
        data: {
          status: "processed",
          processedAt: new Date(),
          meta,
          ...(attempt !== undefined ? { attemptCount: attempt } : {}),
        },
      });
    },
    async markFailed(id: string, error: StoredWebhookError): Promise<void> {
      const attempt = readAttemptMeta(error.meta);
      await delegate.update({
        where: { id },
        data: {
          status: "failed",
          failedAt: new Date(),
          errorMessage: error.message,
          errorStack: error.stack,
          ...(attempt !== undefined ? { attemptCount: attempt } : {}),
        },
      });
    },
    async findById(id: string): Promise<StoredWebhookCall | null> {
      const record = await delegate.findUnique({
        where: { id },
      });
      return record ? mapRecord(record) : null;
    },
    async prune(input: PruneWebhookCallsInput): Promise<number> {
      const result = await delegate.deleteMany({
        where: {
          source: input.source,
          receivedAt: {
            lt: input.olderThan,
          },
        },
      });
      return result.count;
    },
  };
}

function mapRecord(record: unknown): StoredWebhookCall {
  const value = record as Record<string, unknown>;
  return {
    id: String(value.id),
    source: String(value.source),
    url: optionalString(value.url),
    method: String(value.method),
    headers: (value.headers as JsonObject | undefined) ?? {},
    rawBody: String(value.rawBody ?? ""),
    rawBodyEncoding: (value.rawBodyEncoding as "utf8" | "base64" | undefined) ?? "utf8",
    parsedBody: value.payload as StoredWebhookCall["parsedBody"],
    signatureHeader: optionalString(value.signatureHeader),
    status: (value.status as StoredWebhookCall["status"] | undefined) ?? "received",
    attemptCount: Number(value.attemptCount ?? 0),
    meta: value.meta as JsonObject | undefined,
    receivedAt: asDate(value.receivedAt),
    processedAt: value.processedAt ? asDate(value.processedAt) : undefined,
    failedAt: value.failedAt ? asDate(value.failedAt) : undefined,
    errorMessage: optionalString(value.errorMessage),
    errorStack: optionalString(value.errorStack),
  };
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asDate(value: unknown): Date {
  if (value instanceof Date) {
    return value;
  }

  return new Date(String(value));
}

function readAttemptMeta(meta: JsonObject | undefined): number | undefined {
  const attempt = meta?.attempt;
  return typeof attempt === "number" ? attempt : undefined;
}
