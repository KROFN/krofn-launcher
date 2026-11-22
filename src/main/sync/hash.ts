// Adapted from PackGuard (https://github.com/KROFN/packguard) packages/core hash module,
// MIT License, Copyright (c) 2026 KROFN.

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

export const SHA512_HEX = /^[a-f0-9]{128}$/i;

export async function sha512File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha512");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

export function sha512Buffer(buffer: Buffer | Uint8Array): string {
  return createHash("sha512").update(buffer).digest("hex");
}

export function isSha512Hex(value: string): boolean {
  return SHA512_HEX.test(value);
}
