import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { once } from "node:events";

import {
  createWebhookEngine,
  createInMemoryWebhookStore,
  defineQueue,
  defineWebhookConfig,
} from "../dist/index.js";
import { runInit } from "../dist/cli/commands/init.js";
import { runDoctor } from "../dist/cli/commands/doctor.js";
import { runListSources } from "../dist/cli/commands/list-sources.js";
import { runPrune } from "../dist/cli/commands/prune.js";
import { runReplay } from "../dist/cli/commands/replay.js";
import { runWorker } from "../dist/cli/commands/worker.js";
import { webhookExpressRoute, captureExpressRawBody } from "../../express/dist/index.js";

const workspaceRoot = process.cwd();
const expressRequire = createRequire(path.join(workspaceRoot, "examples", "express-prisma", "package.json"));

function sign(rawBody, secret) {
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}

test("engine accepts, stores, and processes a valid webhook", async () => {
  const store = createInMemoryWebhookStore();
  const handled = [];
  const rawBody = JSON.stringify({ ok: true });

  const engine = createWebhookEngine(
    defineWebhookConfig({
      sources: [
        {
          name: "github",
          signingSecret: "secret",
          signatureHeaderName: "x-signature",
          store,
          queue: defineQueue({
            driver: "sync",
          }),
          processor: {
            async handle(input) {
              handled.push(input.call.id);
            },
          },
        },
      ],
    }),
  );

  const result = await engine.handle({
    source: "github",
    method: "POST",
    headers: {
      "x-signature": sign(rawBody, "secret"),
    },
    rawBody,
    parsedBody: { ok: true },
  });

  assert.equal(result.accepted, true);
  assert.equal(result.response.status, 200);
  assert.equal(handled.length, 1);

  const [stored] = store.list();
  assert.equal(stored.status, "processed");
  assert.equal(stored.rawBody, rawBody);
});

test("engine rejects invalid signatures without persistence", async () => {
  const store = createInMemoryWebhookStore();
  const rawBody = JSON.stringify({ ok: false });

  const engine = createWebhookEngine(
    defineWebhookConfig({
      sources: [
        {
          name: "stripe",
          signingSecret: "secret",
          signatureHeaderName: "x-signature",
          store,
          processor: {
            async handle() {},
          },
        },
      ],
    }),
  );

  const result = await engine.handle({
    source: "stripe",
    method: "POST",
    headers: {
      "x-signature": "bad-signature",
    },
    rawBody,
  });

  assert.equal(result.accepted, false);
  assert.equal(result.response.status, 401);
  assert.equal(store.list().length, 0);
});

test("custom queue drivers receive queue-safe payloads", async () => {
  const store = createInMemoryWebhookStore();
  const rawBody = JSON.stringify({ queued: true });
  const payloads = [];

  const engine = createWebhookEngine(
    defineWebhookConfig({
      sources: [
        {
          name: "github",
          signingSecret: "secret",
          signatureHeaderName: "x-signature",
          store,
          queue: {
            async enqueue(payload) {
              payloads.push(payload);
              return {
                accepted: true,
                mode: "custom",
              };
            },
          },
          processor: {
            async handle() {},
          },
        },
      ],
    }),
  );

  const result = await engine.handle({
    source: "github",
    method: "POST",
    headers: {
      "x-signature": sign(rawBody, "secret"),
    },
    rawBody,
  });

  assert.equal(result.accepted, true);
  assert.deepEqual(payloads, [
    {
      callId: result.call.id,
      source: "github",
      attempt: 1,
    },
  ]);
  assert.equal("call" in payloads[0], false);
  assert.equal("processor" in payloads[0], false);
});

test("replay increments attempt count after a failed run", async () => {
  const store = createInMemoryWebhookStore();
  const rawBody = JSON.stringify({ retry: true });
  const attempts = [];
  let shouldFail = true;

  const engine = createWebhookEngine(
    defineWebhookConfig({
      sources: [
        {
          name: "github",
          signingSecret: "secret",
          signatureHeaderName: "x-signature",
          store,
          queue: defineQueue({
            driver: "sync",
          }),
          processor: {
            async handle(input) {
              attempts.push(input.attempt);
              if (shouldFail) {
                throw new Error("first attempt failed");
              }
            },
          },
        },
      ],
    }),
  );

  const firstResult = await engine.handle({
    source: "github",
    method: "POST",
    headers: {
      "x-signature": sign(rawBody, "secret"),
    },
    rawBody,
  });

  assert.equal(firstResult.accepted, false);
  assert.equal(firstResult.response.status, 500);
  assert.deepEqual(attempts, [1]);

  shouldFail = false;
  await engine.replay({
    id: firstResult.call.id,
    source: "github",
  });

  assert.deepEqual(attempts, [1, 2]);
  assert.equal(store.list()[0].attemptCount, 2);
});

test("express adapter handles a real HTTP webhook request", async () => {
  const express = expressRequire("express");
  const store = createInMemoryWebhookStore();
  const handled = [];
  const app = express();
  const secret = "secret";

  app.use(
    express.json({
      verify: captureExpressRawBody(),
    }),
  );

  app.use(
    "/webhooks/github",
    webhookExpressRoute({
      config: defineWebhookConfig({
        sources: [
          {
            name: "github",
            signingSecret: secret,
            signatureHeaderName: "x-signature",
            store,
            processor: {
              async handle(input) {
                handled.push(input.call.id);
              },
            },
          },
        ],
      }),
      source: "github",
    }),
  );

  const server = app.listen(0);
  await once(server, "listening");

  try {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const body = JSON.stringify({ ok: true });
    const response = await fetch(`http://127.0.0.1:${port}/webhooks/github`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature": sign(body, secret),
      },
      body,
    });

    assert.equal(response.status, 200);
    assert.equal(await response.text(), "accepted");
    assert.equal(handled.length, 1);
    assert.equal(store.list()[0].status, "processed");
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("init command generates template-backed scaffolding", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "webhookkit-"));
  const previousCwd = process.cwd();
  process.chdir(cwd);

  try {
    await runInit({
      framework: "express",
      source: "github",
      storage: "memory",
      install: false,
    });
  } finally {
    process.chdir(previousCwd);
  }

  const configContents = await readFile(path.join(cwd, "webhookkit.config.js"), "utf8");
  const routeContents = await readFile(path.join(cwd, "webhookkit", "register-routes.js"), "utf8");

  assert.match(configContents, /defineWebhookConfig/);
  assert.match(routeContents, /webhookExpressRoute/);
});

test("init command supports dry-run without writing files", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "webhookkit-dry-run-"));
  const previousCwd = process.cwd();
  process.chdir(cwd);

  try {
    await runInit({
      framework: "express",
      source: "github",
      storage: "memory",
      install: false,
      dryRun: true,
    });
  } finally {
    process.chdir(previousCwd);
  }

  await assert.rejects(() => readFile(path.join(cwd, "webhookkit.config.js"), "utf8"));
});

test("init command patches a detected Express bootstrap", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "webhookkit-express-patch-"));
  const previousCwd = process.cwd();

  await writeFile(path.join(cwd, "package.json"), JSON.stringify({ type: "module" }, null, 2));
  await writeFile(path.join(cwd, "tsconfig.json"), JSON.stringify({ extends: "./tsconfig.base.json" }, null, 2));
  await mkdir(path.join(cwd, "src"), { recursive: true });
  await writeFile(
    path.join(cwd, "src", "main.ts"),
    [
      'import express from "express";',
      "",
      "const app = express();",
      "app.use(express.json());",
      'app.listen(3000, () => console.log("ready"));',
      "",
    ].join("\n"),
  );

  process.chdir(cwd);

  try {
    await runInit({
      framework: "express",
      source: "github",
      storage: "memory",
      install: false,
    });
  } finally {
    process.chdir(previousCwd);
  }

  const mainContents = await readFile(path.join(cwd, "src", "main.ts"), "utf8");
  assert.match(mainContents, /captureExpressRawBody/);
  assert.match(mainContents, /registerWebhookRoutes/);
  assert.match(mainContents, /verify: captureExpressRawBody\(\)/);
  assert.match(mainContents, /registerWebhookRoutes\(app\)/);
  assert.match(mainContents, /"\.\/webhookkit\/index\.js"/);
});

test("init command patches broader Express bootstrap shapes", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "webhookkit-express-ast-"));
  const previousCwd = process.cwd();

  await writeFile(path.join(cwd, "package.json"), JSON.stringify({ type: "module" }, null, 2));
  await mkdir(path.join(cwd, "src"), { recursive: true });
  await writeFile(
    path.join(cwd, "src", "server.js"),
    [
      'import express from "express";',
      "",
      "const server = express();",
      'server.use(express.json({ limit: "1mb" }));',
      'server.use(express.urlencoded({ extended: true }));',
      "",
      "export function start() {",
      "  return server.listen(4000);",
      "}",
      "",
    ].join("\n"),
  );

  process.chdir(cwd);

  try {
    await runInit({
      framework: "express",
      source: "github",
      storage: "memory",
      install: false,
    });
  } finally {
    process.chdir(previousCwd);
  }

  const serverContents = await readFile(path.join(cwd, "src", "server.js"), "utf8");
  assert.match(serverContents, /captureExpressRawBody/);
  assert.match(serverContents, /limit: "1mb",\n  verify: captureExpressRawBody\(\)/);
  assert.match(serverContents, /registerWebhookRoutes\(server\)/);
});

test("init command patches detected Nest bootstrap files", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "webhookkit-nest-patch-"));
  const previousCwd = process.cwd();

  await writeFile(path.join(cwd, "package.json"), JSON.stringify({ type: "module" }, null, 2));
  await writeFile(path.join(cwd, "tsconfig.json"), JSON.stringify({ extends: "./tsconfig.base.json" }, null, 2));
  await mkdir(path.join(cwd, "src"), { recursive: true });
  await writeFile(
    path.join(cwd, "src", "main.ts"),
    [
      'import { NestFactory } from "@nestjs/core";',
      'import { AppModule } from "./app.module";',
      "",
      "async function bootstrap() {",
      "  const app = await NestFactory.create(AppModule);",
      "  await app.listen(3000);",
      "}",
      "",
      "bootstrap();",
      "",
    ].join("\n"),
  );
  await writeFile(
    path.join(cwd, "src", "app.module.ts"),
    [
      'import { Module } from "@nestjs/common";',
      "",
      "@Module({",
      "  imports: [],",
      "})",
      "export class AppModule {}",
      "",
    ].join("\n"),
  );

  process.chdir(cwd);

  try {
    await runInit({
      framework: "nestjs",
      source: "github",
      storage: "memory",
      install: false,
    });
  } finally {
    process.chdir(previousCwd);
  }

  const mainContents = await readFile(path.join(cwd, "src", "main.ts"), "utf8");
  const appModuleContents = await readFile(path.join(cwd, "src", "app.module.ts"), "utf8");
  const controllerContents = await readFile(path.join(cwd, "src", "webhookkit", "webhook.controller.ts"), "utf8");

  assert.match(mainContents, /rawBody: true/);
  assert.match(appModuleContents, /GithubWebhookModule/);
  assert.match(appModuleContents, /GithubWebhookModule\.register\(\)/);
  assert.match(appModuleContents, /"\.\/webhookkit\/index\.js"/);
  assert.match(controllerContents, /@Controller\("webhooks\/github"\)/);
  assert.match(controllerContents, /@All\(\)/);
});

test("init command patches broader Nest bootstrap shapes", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "webhookkit-nest-ast-"));
  const previousCwd = process.cwd();

  await writeFile(path.join(cwd, "package.json"), JSON.stringify({ type: "module" }, null, 2));
  await writeFile(path.join(cwd, "tsconfig.json"), JSON.stringify({ extends: "./tsconfig.base.json" }, null, 2));
  await mkdir(path.join(cwd, "src"), { recursive: true });
  await writeFile(
    path.join(cwd, "src", "main.ts"),
    [
      'import { NestFactory } from "@nestjs/core";',
      'import { AppModule } from "./app.module";',
      "",
      "async function bootstrap() {",
      "  const app = await NestFactory.create(AppModule, { logger: false });",
      "  await app.listen(3000);",
      "}",
      "",
      "void bootstrap();",
      "",
    ].join("\n"),
  );
  await writeFile(
    path.join(cwd, "src", "app.module.ts"),
    [
      'import { Module } from "@nestjs/common";',
      'import { ExistingModule } from "./existing.module";',
      "",
      "@Module({",
      "  imports: [ExistingModule],",
      "})",
      "export class AppModule {}",
      "",
    ].join("\n"),
  );

  process.chdir(cwd);

  try {
    await runInit({
      framework: "nestjs",
      source: "github",
      storage: "memory",
      install: false,
    });
  } finally {
    process.chdir(previousCwd);
  }

  const mainContents = await readFile(path.join(cwd, "src", "main.ts"), "utf8");
  const appModuleContents = await readFile(path.join(cwd, "src", "app.module.ts"), "utf8");

  assert.match(mainContents, /logger: false,\n  rawBody: true,/);
  assert.match(appModuleContents, /imports: \[ExistingModule, GithubWebhookModule\.register\(\)\]/);
});

test("init command generates Prisma persistence assets", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "webhookkit-prisma-"));
  const previousCwd = process.cwd();
  process.chdir(cwd);

  try {
    await runInit({
      framework: "express",
      source: "github",
      storage: "prisma",
      prismaClientImport: "../lib/prisma",
      install: false,
    });
  } finally {
    process.chdir(previousCwd);
  }

  const configContents = await readFile(path.join(cwd, "webhookkit.config.js"), "utf8");
  const schemaContents = await readFile(path.join(cwd, "prisma", "webhookkit.schema.prisma"), "utf8");
  const persistenceReadme = await readFile(path.join(cwd, "webhookkit", "persistence", "README.md"), "utf8");

  assert.match(configContents, /createPrismaWebhookStore/);
  assert.match(schemaContents, /model WebhookCall/);
  assert.match(persistenceReadme, /schema fragment/i);
});

test("init command generates Mongoose persistence assets", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "webhookkit-mongoose-"));
  const previousCwd = process.cwd();
  process.chdir(cwd);

  try {
    await runInit({
      framework: "nestjs",
      source: "github",
      storage: "mongoose",
      install: false,
    });
  } finally {
    process.chdir(previousCwd);
  }

  const configContents = await readFile(path.join(cwd, "webhookkit.config.js"), "utf8");
  const modelContents = await readFile(path.join(cwd, "webhookkit", "persistence", "webhook-call.model.js"), "utf8");
  const persistenceReadme = await readFile(path.join(cwd, "webhookkit", "persistence", "README.md"), "utf8");

  assert.match(configContents, /createMongooseWebhookStore/);
  assert.match(modelContents, /webhookCallModel/);
  assert.match(modelContents, /applyWebhookCallSchemaIndexes/);
  assert.match(persistenceReadme, /connects to MongoDB/i);
});

test("cli commands operate against loaded config modules", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "webhookkit-cli-"));
  const previousCwd = process.cwd();
  const coreUrl = pathToFileURL(path.resolve("packages/core/dist/index.js")).href;

  await writeFile(
    path.join(cwd, "package.json"),
    JSON.stringify(
      {
        type: "module",
        dependencies: {
          express: "^5.0.0",
        },
      },
      null,
      2,
    ),
  );
  await writeFile(path.join(cwd, "tsconfig.json"), JSON.stringify({}, null, 2));
  await writeFile(path.join(cwd, ".env"), "GITHUB_WEBHOOK_SECRET=secret\n");
  await writeFile(
    path.join(cwd, "state.mjs"),
    [
      `import { createInMemoryWebhookStore } from "${coreUrl}";`,
      "",
      "export const store = createInMemoryWebhookStore();",
      "export const handled = [];",
      "export const started = [];",
      "",
    ].join("\n"),
  );
  await writeFile(
    path.join(cwd, "webhookkit.config.mjs"),
    [
      `import { defineWebhookConfig } from "${coreUrl}";`,
      'import { handled, started, store } from "./state.mjs";',
      "",
      "const queueDriver = {",
      "  async enqueue() {",
      '    return { accepted: true, mode: "custom" };',
      "  },",
      "  async start() {",
      '    started.push("started");',
      "  },",
      "};",
      "",
      "export default defineWebhookConfig({",
      "  sources: [",
      "    {",
      '      name: "github",',
      '      signingSecret: process.env.GITHUB_WEBHOOK_SECRET ?? "",',
      '      signatureHeaderName: "x-signature",',
      "      store,",
      "      queue: queueDriver,",
      "      processor: {",
      "        async handle(input) {",
      "          handled.push(input.call.id);",
      "        },",
      "      },",
      "    },",
      "  ],",
      "});",
      "",
    ].join("\n"),
  );

  const state = await import(pathToFileURL(path.join(cwd, "state.mjs")).href);

  process.chdir(cwd);
  try {
    const logs = await captureConsole(async () => {
      await runDoctor();
      await runListSources({});
    });

    assert.match(logs.join("\n"), /framework: express/);
    assert.match(logs.join("\n"), /source dir: \./);
    assert.match(logs.join("\n"), /github/);

    const oldCall = await state.store.create({
      source: "github",
      method: "POST",
      headers: {},
      rawBody: "{}",
      rawBodyEncoding: "utf8",
      status: "received",
      attemptCount: 0,
      meta: {},
    });
    oldCall.receivedAt = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);

    const replayCall = await state.store.create({
      source: "github",
      method: "POST",
      headers: {},
      rawBody: "{}",
      rawBodyEncoding: "utf8",
      status: "received",
      attemptCount: 0,
      meta: {},
    });

    await runReplay({
      id: replayCall.id,
    });

    assert.deepEqual(state.handled, [replayCall.id]);

    await runWorker({});
    assert.deepEqual(state.started, ["started"]);

    await runPrune({
      days: "30",
    });

    assert.equal(state.store.list().some((item) => item.id === oldCall.id), false);
    assert.equal(state.store.list().some((item) => item.id === replayCall.id), true);
  } finally {
    process.chdir(previousCwd);
  }
});

async function captureConsole(run) {
  const messages = [];
  const original = console.log;
  console.log = (...args) => {
    messages.push(args.map((value) => String(value)).join(" "));
  };

  try {
    await run();
    return messages;
  } finally {
    console.log = original;
  }
}
