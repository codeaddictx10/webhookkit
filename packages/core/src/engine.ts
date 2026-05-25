import { ensureBuffer, getHeader, normalizeHeaders, serializeBody } from "./body.js";
import { resolveWebhookSource } from "./config.js";
import { resolveQueueDriver, serializeError } from "./defaults.js";
import type {
  StoredWebhookCall,
  WebhookConfig,
  WebhookEngine,
  WebhookHandleResult,
  WebhookJobPayload,
  WebhookHooks,
  WebhookRequestInput,
} from "./types.js";

async function callHook(hooks: WebhookHooks, key: keyof WebhookHooks, ...args: unknown[]): Promise<void> {
  const hook = hooks[key] as ((...values: unknown[]) => unknown) | undefined;
  if (!hook) {
    return;
  }

  await hook(...args);
}

export function createWebhookEngine(config: WebhookConfig): WebhookEngine {
  const engine: WebhookEngine = {
    config,
    async handle(request: WebhookRequestInput): Promise<WebhookHandleResult> {
      const sourceName = request.source;
      if (!sourceName) {
        throw new Error("A webhook source name is required.");
      }

      const source = resolveWebhookSource(config, sourceName);

      if (!source.allowedMethods.includes(request.method.toUpperCase())) {
        return {
          accepted: false,
          ignored: false,
          response: await source.responseBuilder.methodNotAllowed(request, source),
        };
      }

      const rawBody = ensureBuffer(request.rawBody);
      const signatureHeader = getHeader(request.headers, source.signatureHeaderName);
      const signatureValid = await source.signatureValidator.isValid({
        request,
        source,
        rawBody,
        signatureHeader,
      });

      if (!signatureValid) {
        await callHook(source.hooks, "onSignatureFailed", request, source);
        return {
          accepted: false,
          ignored: false,
          response: await source.responseBuilder.invalidSignature(request, source),
        };
      }

      const shouldProcess = await source.webhookProfile.shouldProcess({
        request,
        source,
      });

      if (!shouldProcess) {
        return {
          accepted: false,
          ignored: true,
          response: await source.responseBuilder.ignored(request, source),
        };
      }

      const persisted = await source.store.create({
        source: source.name,
        method: request.method.toUpperCase(),
        url: request.url,
        headers: normalizeHeaders(request.headers),
        ...serializeBody(rawBody),
        parsedBody: request.parsedBody,
        signatureHeader,
        status: "received",
        meta: source.meta,
      });

      await callHook(source.hooks, "onPersisted", persisted, source);

      const payload: WebhookJobPayload = {
        callId: persisted.id,
        source: source.name,
        attempt: persisted.attemptCount + 1,
      };
      const queueDriver = resolveQueueDriver(source.queue, {
        run: engine.runJob,
      });

      try {
        const enqueueResult = await queueDriver.enqueue(payload);

        if (enqueueResult.mode !== "sync" && source.store.markQueued) {
          await source.store.markQueued(persisted.id, {
            queueMode: enqueueResult.mode,
          });
        }
      } catch (error) {
        const serialized = serializeError(error);
        if (source.store.markFailed) {
          await source.store.markFailed(persisted.id, serialized);
        }

        await callHook(source.hooks, "onQueueFailed", persisted, source, serialized);

        return {
          accepted: false,
          ignored: false,
          response: await source.responseBuilder.internalError(request, source, error),
          call: persisted,
        };
      }

      return {
        accepted: true,
        ignored: false,
        response: await source.responseBuilder.accepted(request, source),
        call: persisted,
      };
    },
    resolveSource(name: string) {
      return resolveWebhookSource(config, name);
    },
    async runJob(payload: WebhookJobPayload): Promise<StoredWebhookCall> {
      const source = engine.resolveSource(payload.source);

      if (!source.store.findById) {
        throw new Error(`Webhook source "${payload.source}" does not support queued job execution because its store cannot load records by id.`);
      }

      const call = await source.store.findById(payload.callId);
      if (!call) {
        throw new Error(`Webhook call "${payload.callId}" was not found in source "${payload.source}".`);
      }

      await callHook(source.hooks, "onProcessingStarted", call, source);

      try {
        await source.processor.handle({
          call,
          source,
          attempt: payload.attempt,
        });

        if (source.store.markProcessed) {
          await source.store.markProcessed(call.id, {
            completedBy: "processor",
            attempt: payload.attempt,
          });
        }

        await callHook(source.hooks, "onProcessingSucceeded", call, source);
        return call;
      } catch (error) {
        const serialized = {
          ...serializeError(error),
          meta: {
            attempt: payload.attempt,
          },
        };

        if (source.store.markFailed) {
          await source.store.markFailed(call.id, serialized);
        }

        await callHook(source.hooks, "onProcessingFailed", call, source, serialized);
        throw error;
      }
    },
    async prune(input) {
      const olderThan = input?.olderThan ?? new Date();
      const sources = input?.source ? [engine.resolveSource(input.source)] : config.sources.map((item) => engine.resolveSource(item.name));
      let total = 0;

      for (const source of sources) {
        if (!source.store.prune) {
          continue;
        }

        total += await source.store.prune({
          source: source.name,
          olderThan,
        });
      }

      return total;
    },
    async replay(input: { id: string; source?: string }): Promise<StoredWebhookCall> {
      const sources = input.source ? [engine.resolveSource(input.source)] : config.sources.map((item) => engine.resolveSource(item.name));

      for (const source of sources) {
        if (!source.store.findById) {
          continue;
        }

        const call = await source.store.findById(input.id);
        if (!call) {
          continue;
        }

        try {
          const replayed = await engine.runJob({
            callId: call.id,
            source: source.name,
            attempt: call.attemptCount + 1,
          });
          return replayed;
        } catch (error) {
          const serialized = serializeError(error);
          await callHook(source.hooks, "onDispatchFailed", call, source, serialized);
          throw error;
        }
      }

      throw new Error(`Webhook call "${input.id}" was not found in configured stores.`);
    },
    listSources() {
      return config.sources.map((source) => source.name);
    },
    async startWorker() {
      for (const source of config.sources.map((item) => engine.resolveSource(item.name))) {
        const queueDriver = resolveQueueDriver(source.queue, {
          run: engine.runJob,
        });
        await queueDriver.start?.({
          run: engine.runJob,
        });
      }
    },
  };

  return engine;
}
