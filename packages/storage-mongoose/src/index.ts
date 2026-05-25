import type {
  CreateWebhookCallInput,
  PruneWebhookCallsInput,
  StoredWebhookCall,
  StoredWebhookError,
  WebhookStore,
} from "@webhookkit/webhook-client";
import type { JsonObject } from "@webhookkit/webhook-types";

type MongooseQueryLike<T> = PromiseLike<T> | {
  exec(): Promise<T>;
};

interface MongooseModelLike<RecordShape> {
  create(doc: Record<string, unknown>): MongooseQueryLike<RecordShape> | RecordShape;
  findById(id: string): MongooseQueryLike<RecordShape | null> | RecordShape | null;
  findByIdAndUpdate(
    id: string,
    update: Record<string, unknown>,
    options?: Record<string, unknown>,
  ): MongooseQueryLike<RecordShape | null> | RecordShape | null;
  deleteMany(filter: Record<string, unknown>): MongooseQueryLike<{ deletedCount?: number }> | { deletedCount?: number };
}

export interface MongooseIndexDefinition {
  fields: Record<string, 1 | -1>;
  options?: Record<string, unknown>;
}

interface MongooseSchemaLike {
  index(fields: Record<string, 1 | -1>, options?: Record<string, unknown>): void;
}

export interface MongooseWebhookStoreOptions<RecordShape = Record<string, unknown>> {
  model: MongooseModelLike<RecordShape>;
}

export const webhookCallSchemaDefinition: Record<string, unknown> = {
  source: { type: String, required: true, index: true },
  method: { type: String, required: true },
  url: { type: String },
  headers: { type: Object, required: true, default: {} },
  rawBody: { type: String, required: true },
  rawBodyEncoding: { type: String, required: true, enum: ["utf8", "base64"], default: "utf8" },
  payload: { type: Object },
  signatureHeader: { type: String },
  status: { type: String, required: true, index: true },
  attemptCount: { type: Number, required: true, default: 0 },
  meta: { type: Object },
  receivedAt: { type: Date, required: true, default: () => new Date(), index: true },
  processedAt: { type: Date },
  failedAt: { type: Date },
  errorMessage: { type: String },
  errorStack: { type: String },
};

export const webhookCallSchemaIndexes: MongooseIndexDefinition[] = [
  {
    fields: {
      source: 1,
      receivedAt: -1,
    },
  },
  {
    fields: {
      status: 1,
      receivedAt: -1,
    },
  },
];

export function applyWebhookCallSchemaIndexes(schema: MongooseSchemaLike): void {
  for (const indexDefinition of webhookCallSchemaIndexes) {
    schema.index(indexDefinition.fields, indexDefinition.options);
  }
}

export function createMongooseWebhookStore<RecordShape = Record<string, unknown>>(
  options: MongooseWebhookStoreOptions<RecordShape>,
): WebhookStore {
  const { model } = options;

  return {
    async create(call: CreateWebhookCallInput): Promise<StoredWebhookCall> {
      const created = await resolveQuery(
        model.create({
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
          receivedAt: new Date(),
        }),
      );

      return mapRecord(created);
    },
    async markQueued(id: string, meta?: JsonObject): Promise<void> {
      await resolveQuery(
        model.findByIdAndUpdate(
          id,
          {
            $set: {
              status: "queued",
              meta,
            },
          },
          { new: true },
        ),
      );
    },
    async markProcessed(id: string, meta?: JsonObject): Promise<void> {
      await resolveQuery(
        model.findByIdAndUpdate(
          id,
          {
            $set: {
              status: "processed",
              processedAt: new Date(),
              meta,
              ...(readAttemptMeta(meta) !== undefined ? { attemptCount: readAttemptMeta(meta) } : {}),
            },
          },
          { new: true },
        ),
      );
    },
    async markFailed(id: string, error: StoredWebhookError): Promise<void> {
      const attempt = readAttemptMeta(error.meta);
      await resolveQuery(
        model.findByIdAndUpdate(
          id,
          {
            $set: {
              status: "failed",
              failedAt: new Date(),
              errorMessage: error.message,
              errorStack: error.stack,
              ...(attempt !== undefined ? { attemptCount: attempt } : {}),
            },
          },
          { new: true },
        ),
      );
    },
    async findById(id: string): Promise<StoredWebhookCall | null> {
      const record = await resolveQuery(model.findById(id));
      return record ? mapRecord(record) : null;
    },
    async prune(input: PruneWebhookCallsInput): Promise<number> {
      const result = await resolveQuery(
        model.deleteMany({
          ...(input.source ? { source: input.source } : {}),
          receivedAt: {
            $lt: input.olderThan,
          },
        }),
      );

      return Number(result.deletedCount ?? 0);
    },
  };
}

async function resolveQuery<T>(query: MongooseQueryLike<T> | T): Promise<T> {
  if (query && typeof query === "object" && "exec" in query && typeof query.exec === "function") {
    return query.exec();
  }

  return await Promise.resolve(query as T | PromiseLike<T>);
}

function mapRecord(record: unknown): StoredWebhookCall {
  const value = toPlainRecord(record);
  const id = value.id ?? value._id;

  return {
    id: String(id),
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

function toPlainRecord(record: unknown): Record<string, unknown> {
  const value = record as {
    toObject?: () => Record<string, unknown>;
  } & Record<string, unknown>;

  if (typeof value.toObject === "function") {
    return value.toObject();
  }

  return value;
}

function readAttemptMeta(meta: JsonObject | undefined): number | undefined {
  const value = meta?.attempt;
  return typeof value === "number" ? value : undefined;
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
