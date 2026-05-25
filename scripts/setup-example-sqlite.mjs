import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import process from "node:process";
import { mkdirSync } from "node:fs";

const target = process.argv[2];

if (!target) {
  console.error("Usage: node scripts/setup-example-sqlite.mjs <sqlite-file-path>");
  process.exit(1);
}

const databasePath = path.resolve(process.cwd(), target);
mkdirSync(path.dirname(databasePath), { recursive: true });

const database = new DatabaseSync(databasePath);

database.exec(`
  CREATE TABLE IF NOT EXISTS "WebhookCall" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "source" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "url" TEXT,
    "headers" TEXT NOT NULL,
    "rawBody" TEXT NOT NULL,
    "rawBodyEncoding" TEXT NOT NULL DEFAULT 'utf8',
    "payload" TEXT,
    "signatureHeader" TEXT,
    "status" TEXT NOT NULL DEFAULT 'received',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "meta" TEXT,
    "receivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" DATETIME,
    "failedAt" DATETIME,
    "errorMessage" TEXT,
    "errorStack" TEXT
  );

  CREATE INDEX IF NOT EXISTS "WebhookCall_source_receivedAt_idx"
    ON "WebhookCall" ("source", "receivedAt");

  CREATE INDEX IF NOT EXISTS "WebhookCall_status_receivedAt_idx"
    ON "WebhookCall" ("status", "receivedAt");
`);

database.close();
console.log(`Initialized SQLite schema at ${databasePath}`);
