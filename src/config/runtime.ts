/** Runtime safety flags. DRY_RUN defaults to ON and Phase 1 has no sending code at all. */
export const runtime = {
  dryRun: (process.env.DRY_RUN ?? "true").toLowerCase() !== "false",
  aiProvider: process.env.AI_PROVIDER ?? "mock",
  databaseConfigured: Boolean(process.env.DATABASE_URL),
};
