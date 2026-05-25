import { createWebhookEngine } from "@webhookkit/webhook-client";
import type { WebhookConfig, WebhookRequestInput } from "@webhookkit/webhook-client";
import type { StringMap } from "@webhookkit/webhook-types";

export interface NestLikeRequest {
  method: string;
  headers: StringMap;
  url?: string;
  originalUrl?: string;
  body?: unknown;
  rawBody?: Buffer | Uint8Array | string;
}

export interface NestLikeResponse {
  status(code: number): this;
  setHeader(name: string, value: string): void;
  send(body?: string): void;
}

export interface NestWebhookHandleInput {
  req: NestLikeRequest;
  res: NestLikeResponse;
  source: string;
}

export class NestWebhookHandler {
  private readonly engine;

  constructor(private readonly config: WebhookConfig) {
    this.engine = createWebhookEngine(config);
  }

  async handle(input: NestWebhookHandleInput): Promise<void> {
    const result = await this.engine.handle({
      source: input.source,
      method: input.req.method,
      headers: input.req.headers,
      url: input.req.originalUrl ?? input.req.url,
      rawBody: readRawBody(input.req),
      parsedBody: input.req.body as WebhookRequestInput["parsedBody"],
      context: input.req,
    });

    for (const [name, value] of Object.entries(result.response.headers ?? {})) {
      input.res.setHeader(name, value);
    }

    input.res.status(result.response.status).send(result.response.body);
  }
}

export function createNestWebhookHandler(config: WebhookConfig): NestWebhookHandler {
  return new NestWebhookHandler(config);
}

export function captureNestRawBody(request: NestLikeRequest, buffer: Buffer): void {
  request.rawBody = Buffer.from(buffer);
}

export const attachNestRawBody = captureNestRawBody;

function readRawBody(request: NestLikeRequest): Buffer | Uint8Array | string {
  if (request.rawBody !== undefined) {
    return request.rawBody;
  }

  if (request.body === undefined || request.body === null) {
    return Buffer.alloc(0);
  }

  if (typeof request.body === "string" || Buffer.isBuffer(request.body) || request.body instanceof Uint8Array) {
    return request.body;
  }

  throw new Error("Nest raw body was not found on the request. Enable raw body capture before handling webhooks.");
}
