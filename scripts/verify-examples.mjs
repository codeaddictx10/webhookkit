import { createHmac } from "node:crypto";
import { spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";

const rootDir = process.cwd();
const expressDir = path.join(rootDir, "examples", "express-prisma");
const nestDir = path.join(rootDir, "examples", "nestjs-prisma");

await verifyExpressExample();
await verifyNestExample();

async function verifyExpressExample() {
  const port = "3101";
  const secret = "dev-secret";

  console.log("verify examples: express-prisma");
  await runCommand("pnpm", ["prisma:generate"], { cwd: expressDir, env: withLocalCache(expressDir) });
  await runCommand("pnpm", ["db:setup"], { cwd: expressDir, env: withLocalCache(expressDir) });

  const server = startProcess("node", ["src/main.js"], {
    cwd: expressDir,
    env: {
      ...process.env,
      GITHUB_WEBHOOK_SECRET: secret,
      PORT: port,
    },
  });

  try {
    await waitForHttp(`http://127.0.0.1:${port}/`);
    const health = await fetchJson(`http://127.0.0.1:${port}/`);
    if (!health.ok || health.service !== "express-prisma-example") {
      throw new Error("Express example health check returned an unexpected payload.");
    }

    const response = await sendWebhook(`http://127.0.0.1:${port}/webhooks/github`, secret, {
      example: "express",
    });
    if (response.status !== 200 || response.body !== "accepted") {
      throw new Error(`Express example webhook request failed: ${response.status} ${response.body}`);
    }
  } finally {
    await stopProcess(server);
  }
}

async function verifyNestExample() {
  const port = "3102";
  const secret = "dev-secret";

  console.log("verify examples: nestjs-prisma");
  await runCommand("pnpm", ["prisma:generate"], { cwd: nestDir, env: withLocalCache(nestDir) });
  await runCommand("pnpm", ["db:setup"], { cwd: nestDir, env: withLocalCache(nestDir) });
  await runCommand("pnpm", ["compile"], {
    cwd: nestDir,
    env: {
      ...withLocalCache(nestDir),
      GITHUB_WEBHOOK_SECRET: secret,
      PORT: port,
    },
  });

  const server = startProcess("node", ["dist/src/main.js"], {
    cwd: nestDir,
    env: {
      ...process.env,
      GITHUB_WEBHOOK_SECRET: secret,
      PORT: port,
    },
  });

  try {
    await waitForHttp(`http://127.0.0.1:${port}/webhooks/github`, { allow405: true });
    const response = await sendWebhook(`http://127.0.0.1:${port}/webhooks/github`, secret, {
      example: "nestjs",
    });
    if (response.status !== 200 || response.body !== "accepted") {
      throw new Error(`Nest example webhook request failed: ${response.status} ${response.body}`);
    }
  } finally {
    await stopProcess(server);
  }
}

function sign(body, secret) {
  return createHmac("sha256", secret).update(body).digest("hex");
}

async function sendWebhook(url, secret, payload) {
  const body = JSON.stringify(payload);
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-signature": sign(body, secret),
    },
    body,
  });

  return {
    status: response.status,
    body: await response.text(),
  };
}

async function fetchJson(url) {
  const response = await fetch(url);
  return response.json();
}

function startProcess(command, args, options) {
  const child = spawn(command, args, {
    ...options,
    stdio: ["ignore", "pipe", "pipe"],
  });

  child.stdout.on("data", (chunk) => {
    process.stdout.write(chunk);
  });
  child.stderr.on("data", (chunk) => {
    process.stderr.write(chunk);
  });

  return child;
}

async function stopProcess(child) {
  if (child.exitCode !== null) {
    return;
  }

  child.kill("SIGTERM");
  const stopped = await waitForExit(child, 5_000);
  if (!stopped) {
    child.kill("SIGKILL");
    await waitForExit(child, 5_000);
  }
}

async function waitForExit(child, timeoutMs) {
  return await Promise.race([
    new Promise((resolve) => {
      child.once("exit", () => resolve(true));
    }),
    delay(timeoutMs).then(() => false),
  ]);
}

async function waitForHttp(url, options = {}) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < 30_000) {
    try {
      const response = await fetch(url, {
        method: options.allow405 ? "GET" : "GET",
      });
      if (response.ok || (options.allow405 && response.status === 405)) {
        return;
      }
    } catch {
      // server not ready yet
    }

    await delay(250);
  }

  throw new Error(`Timed out waiting for ${url}`);
}

async function runCommand(command, args, options) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      ...options,
      stdio: "inherit",
    });

    child.once("exit", (code) => {
      if (code === 0) {
        resolve(undefined);
        return;
      }

      reject(new Error(`${command} ${args.join(" ")} exited with code ${String(code)}`));
    });
  });
}

function withLocalCache(cwd) {
  return {
    ...process.env,
    XDG_CACHE_HOME: path.join(cwd, ".cache"),
  };
}
