// Transaction journal — adapted from PackGuard (https://github.com/KROFN/packguard)
// packages/core transaction module, MIT License, Copyright (c) 2026 KROFN.
// Written under the instance's `.launcher/transactions/` directory.

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createTargetJail, type TargetJail } from "./pathJail";
import type { SyncPlan } from "./planner";

export type TransactionStatus = "started" | "completed" | "failed" | "rolled_back";

export interface TransactionJournal {
  id: string;
  startedAt: string;
  completedAt?: string;
  status: TransactionStatus;
  targetRoot: string;
  packId: string;
  packVersion: string;
  plannedOperations: Array<{ type: string; path: string }>;
  completedOperations: Array<{ type: string; path: string; at: string }>;
  backupRecords: Array<{ path: string; backupPath: string }>;
  quarantineRecords: Array<{ from: string; to: string }>;
  /** Files newly created by this transaction (download_install / download_seed). */
  createdRecords: Array<{ path: string }>;
  error?: { name: string; message: string };
}

export interface CreatedTransaction {
  journal: TransactionJournal;
  journalPath: string;
  jail: TargetJail;
  transactionId: string;
}

export function createTransactionId(now = new Date()): string {
  const safeTimestamp = now.toISOString().replace(/[:.]/g, "-");
  const token = Math.random().toString(16).slice(2, 10);
  return `tx_${safeTimestamp}_${token}`;
}

export async function createTransaction(plan: SyncPlan, transactionId?: string): Promise<CreatedTransaction> {
  const jail = createTargetJail(plan.targetRoot);
  const id = transactionId ?? createTransactionId();
  const startedAt = new Date().toISOString();
  const journalSafePath = jail.resolve(`.launcher/transactions/${id}.json`);
  const journal: TransactionJournal = {
    id,
    startedAt,
    status: "started",
    targetRoot: jail.targetRoot,
    packId: plan.packId,
    packVersion: plan.packVersion,
    plannedOperations: plan.entries
      .filter((entry) => entry.action !== "none" && entry.action !== "extra_leave" && entry.action !== "keep_local")
      .map((entry) => ({ type: entry.action, path: entry.path })),
    completedOperations: [],
    backupRecords: [],
    quarantineRecords: [],
    createdRecords: [],
  };
  await writeJournalFile(journalSafePath.absolutePath, journal);
  return { journal, journalPath: journalSafePath.absolutePath, jail, transactionId: id };
}

export async function recordOperation(created: CreatedTransaction, type: string, path: string): Promise<TransactionJournal> {
  const updated: TransactionJournal = {
    ...created.journal,
    completedOperations: [
      ...created.journal.completedOperations,
      { type, path, at: new Date().toISOString() },
    ],
  };
  await writeJournalFile(created.journalPath, updated);
  created.journal = updated;
  return updated;
}

export async function recordBackup(created: CreatedTransaction, path: string, backupPath: string): Promise<void> {
  const updated: TransactionJournal = {
    ...created.journal,
    backupRecords: [...created.journal.backupRecords, { path, backupPath }],
  };
  await writeJournalFile(created.journalPath, updated);
  created.journal = updated;
}

export async function recordQuarantine(created: CreatedTransaction, from: string, to: string): Promise<void> {
  const updated: TransactionJournal = {
    ...created.journal,
    quarantineRecords: [...created.journal.quarantineRecords, { from, to }],
  };
  await writeJournalFile(created.journalPath, updated);
  created.journal = updated;
}

export async function recordCreatedFile(created: CreatedTransaction, path: string): Promise<void> {
  const updated: TransactionJournal = {
    ...created.journal,
    createdRecords: [...created.journal.createdRecords, { path }],
  };
  await writeJournalFile(created.journalPath, updated);
  created.journal = updated;
}

export async function markTransaction(created: CreatedTransaction, status: TransactionStatus, error?: unknown): Promise<TransactionJournal> {
  const updated: TransactionJournal = {
    ...created.journal,
    status,
    completedAt: new Date().toISOString(),
    error:
      error instanceof Error
        ? { name: error.name, message: error.message }
        : error !== undefined
          ? { name: "Error", message: String(error) }
          : undefined,
  };
  await writeJournalFile(created.journalPath, updated);
  created.journal = updated;
  return updated;
}

async function writeJournalFile(journalPath: string, journal: TransactionJournal): Promise<void> {
  await mkdir(path.dirname(journalPath), { recursive: true });
  await writeFile(journalPath, `${JSON.stringify(journal, null, 2)}\n`, "utf8");
}
