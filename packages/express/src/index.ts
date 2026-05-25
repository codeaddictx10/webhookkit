import { createWebhookEngine, ensureBuffer } from "@webhookkit/webhook-client";
import type {
  WebhookConfig,
  WebhookHandleResult,
  WebhookRequestInput,
} from "@webhookkit/webhook-client";
import type { StringMap } from "@webhookkit/webhook-types";

export interface ExpressLikeRequest {
  method: string;
  headers: StringMap;
  url?: string;
  originalUrl?: string;
  body?: unknown;
  rawBody?: Buffer | Uint8Array | string;
}

export interface ExpressLikeResponse {
  status(code: number): this;
  setHeader(name: string, value: string): void;
  send(body?: string): void;
}

export type ExpressNextFunction = (error?: unknown) => void;

export interface WebhookExpressRouteOptions {
  config: WebhookConfig;
  source: string;
}

export function webhookExpressRoute(options: WebhookExpressRouteOptions) {
  const engine = createWebhookEngine(options.config);

  return async function expressWebhookRoute(
    req: ExpressLikeRequest,
    res: ExpressLikeResponse,
    next?: ExpressNextFunction,
  ): Promise<void> {
    try {
      const result = await engine.handle(toWebhookRequest(req, options.source));
      applyResponse(res, result);
    } catch (error) {
      if (next) {
        next(error);
        return;
      }

      throw error;
    }
  };
}

export const createExpressWebhookRoute = webhookExpressRoute;

export function captureExpressRawBody() {
  return function saveRawBody(_req: unknown, _res: unknown, buffer: Buffer): void {
    const req = _req as ExpressLikeRequest;
    req.rawBody = Buffer.from(buffer);
  };
}

export const createExpressRawBodyCapture = captureExpressRawBody;

export function toWebhookRequest(req: ExpressLikeRequest, source: string): WebhookRequestInput {
  return {
    source,
    method: req.method,
    headers: req.headers,
    url: req.originalUrl ?? req.url,
    rawBody: readRawBody(req),
    parsedBody: req.body as WebhookRequestInput["parsedBody"],
    context: req,
  };
}

export const toExpressWebhookRequest = toWebhookRequest;

function readRawBody(req: ExpressLikeRequest): Buffer | string | Uint8Array {
  if (req.rawBody !== undefined) {
    return req.rawBody;
  }

  if (req.body === undefined || req.body === null) {
    return Buffer.alloc(0);
  }

  if (typeof req.body === "string" || Buffer.isBuffer(req.body) || req.body instanceof Uint8Array) {
    return req.body;
  }

  throw new Error(
    "Express raw body was not found on the request. Configure a raw-body capture hook and assign req.rawBody before webhook handling.",
  );
}

function applyResponse(res: ExpressLikeResponse, result: WebhookHandleResult): void {
  for (const [name, value] of Object.entries(result.response.headers ?? {})) {
    res.setHeader(name, value);
  }

  res.status(result.response.status).send(result.response.body);
}
