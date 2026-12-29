import "server-only";
import type { z } from "zod";
import type { evidenceGroupSchema } from "@/lib/accounting-review-contract";
import { accountingDigest } from "@/lib/accounting-wire";
export const evidenceGroupPayloadHash = (
  input: Omit<z.output<typeof evidenceGroupSchema>, "expectedHash">
) => accountingDigest({ kind: "evidence-group-v1", ...input });
