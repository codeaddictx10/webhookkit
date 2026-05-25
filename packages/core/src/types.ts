import type { JsonObject, JsonValue, MaybePromise, StringMap } from "@webhookkit/webhook-types";

export type RawBodyInput = Buffer | Uint8Array | string;

export type StoredWebhookStatus =
  | "received"
  | "queued"
  | "processed"
  | "failed"
  | "ignored";

export interface WebhookRequestInput {
  source?: string;
  method: string;
  url?: string;
  headers: StringMap;
  rawBody: RawBodyInput;
  parsedBody?: JsonValue;
  context?: unknown;
}

export interface WebhookResponse {
  status: number;
  headers?: Record<string, string>;
  body?: string;
}

export interface StoredWebhookError {
  message: string;
  stack?: string;
  code?: string;
  meta?: JsonObject;
}

export interface CreateWebhookCallInput {
  source: string;
  url?: string;
  method: string;
  headers: JsonObject;
  rawBody: string;
  rawBodyEncoding: "utf8" | "base64";
  parsedBody?: JsonValue;
  signatureHeader?: string;
  status: StoredWebhookStatus;
  attemptCount?: number;
  meta?: JsonObject;
}

export interface StoredWebhookCall extends Omit<CreateWebhookCallInput, "attemptCount"> {
  id: string;
  attemptCount: number;
  receivedAt: Date;
  processedAt?: Date;
  failedAt?: Date;
  errorMessage?: string;
  errorStack?: string;
}

export interface SignatureValidationInput {
  request: WebhookRequestInput;
  source: ResolvedWebhookSourceConfig;
  rawBody: Buffer;
  signatureHeader?: string;
}

export interface WebhookProfileInput {
  request: WebhookRequestInput;
  source: ResolvedWebhookSourceConfig;
}

export interface ProcessWebhookInput {
  call: StoredWebhookCall;
  source: ResolvedWebhookSourceConfig;
  attempt: number;
}

export interface WebhookJobPayload {
  callId: string;
  source: string;
  attempt: number;
}

export interface EnqueueWebhookJobResult {
  accepted: boolean;
  mode: "sync" | "async" | "custom";
  reference?: string;
}

export interface PruneWebhookCallsInput {
  source?: string;
  olderThan: Date;
}

export interface SignatureValidator {
  isValid(input: SignatureValidationInput): MaybePromise<boolean>;
}

export interface WebhookProfile {
  shouldProcess(input: WebhookProfileInput): MaybePromise<boolean>;
}

export interface WebhookProcessor {
  handle(input: ProcessWebhookInput): MaybePromise<void>;
}

export interface WebhookStore {
  create(call: CreateWebhookCallInput): Promise<StoredWebhookCall>;
  markQueued?(id: string, meta?: JsonObject): Promise<void>;
  markProcessed?(id: string, meta?: JsonObject): Promise<void>;
  markFailed?(id: string, error: StoredWebhookError): Promise<void>;
  findById?(id: string): Promise<StoredWebhookCall | null>;
  prune?(input: PruneWebhookCallsInput): Promise<number>;
}

export interface WebhookJobRunner {
  run(payload: WebhookJobPayload): Promise<StoredWebhookCall>;
}

export interface WebhookQueueDriver {
  enqueue(payload: WebhookJobPayload): Promise<EnqueueWebhookJobResult>;
  start?(input: WebhookJobRunner): MaybePromise<void>;
}

export interface WebhookResponseBuilder {
  accepted(request: WebhookRequestInput, source: ResolvedWebhookSourceConfig): MaybePromise<WebhookResponse>;
  ignored(request: WebhookRequestInput, source: ResolvedWebhookSourceConfig): MaybePromise<WebhookResponse>;
  invalidSignature(request: WebhookRequestInput, source: ResolvedWebhookSourceConfig): MaybePromise<WebhookResponse>;
  methodNotAllowed(request: WebhookRequestInput, source: ResolvedWebhookSourceConfig): MaybePromise<WebhookResponse>;
  internalError(
    request: WebhookRequestInput,
    source: ResolvedWebhookSourceConfig,
    error: unknown,
  ): MaybePromise<WebhookResponse>;
}

export interface WebhookHooks {
  onSignatureFailed?(request: WebhookRequestInput, source: ResolvedWebhookSourceConfig): MaybePromise<void>;
  onPersisted?(call: StoredWebhookCall, source: ResolvedWebhookSourceConfig): MaybePromise<void>;
  onDispatchFailed?(
    call: StoredWebhookCall,
    source: ResolvedWebhookSourceConfig,
    error: StoredWebhookError,
  ): MaybePromise<void>;
  onQueueFailed?(
    call: StoredWebhookCall,
    source: ResolvedWebhookSourceConfig,
    error: StoredWebhookError,
  ): MaybePromise<void>;
  onProcessingStarted?(call: StoredWebhookCall, source: ResolvedWebhookSourceConfig): MaybePromise<void>;
  onProcessingFailed?(
    call: StoredWebhookCall,
    source: ResolvedWebhookSourceConfig,
    error: StoredWebhookError,
  ): MaybePromise<void>;
  onProcessingSucceeded?(call: StoredWebhookCall, source: ResolvedWebhookSourceConfig): MaybePromise<void>;
}

export interface WebhookQueueDefinition {
  driver?: "sync" | "async" | WebhookQueueDriver;
}

export interface WebhookSourceConfig {
  name: string;
  signingSecret: string;
  signatureHeaderName?: string;
  signatureValidator?: SignatureValidator;
  webhookProfile?: WebhookProfile;
  processor: WebhookProcessor;
  responseBuilder?: WebhookResponseBuilder;
  allowedMethods?: string[];
  store: WebhookStore;
  queue?: WebhookQueueDefinition | WebhookQueueDriver;
  retentionDays?: number;
  meta?: JsonObject;
  hooks?: WebhookHooks;
}

export interface WebhookConfig {
  sources: WebhookSourceConfig[];
  hooks?: WebhookHooks;
}

export interface ResolvedWebhookSourceConfig
  extends Omit<
    WebhookSourceConfig,
    "signatureValidator" | "webhookProfile" | "responseBuilder" | "hooks" | "allowedMethods"
  > {
  signatureHeaderName: string;
  signatureValidator: SignatureValidator;
  webhookProfile: WebhookProfile;
  responseBuilder: WebhookResponseBuilder;
  allowedMethods: string[];
  queue: WebhookQueueDefinition | WebhookQueueDriver;
  hooks: WebhookHooks;
}

export interface WebhookHandleResult {
  response: WebhookResponse;
  call?: StoredWebhookCall;
  accepted: boolean;
  ignored: boolean;
}

export interface WebhookEngine {
  readonly config: WebhookConfig;
  handle(request: WebhookRequestInput): Promise<WebhookHandleResult>;
  resolveSource(name: string): ResolvedWebhookSourceConfig;
  runJob(payload: WebhookJobPayload): Promise<StoredWebhookCall>;
  prune(input?: { source?: string; olderThan?: Date }): Promise<number>;
  replay(input: { id: string; source?: string }): Promise<StoredWebhookCall>;
  listSources(): string[];
  startWorker(): Promise<void>;
}
