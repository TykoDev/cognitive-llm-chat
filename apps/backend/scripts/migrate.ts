import { load } from "@std/dotenv";
await load({ export: true, allowEmptyValues: true });
import { closePool, runMigrations } from "../services/postgres.ts";

console.log("Running migrations...");
try {
  const applied = await runMigrations();
  console.log(`Applied ${applied.length} migrations.`);
} catch (error) {
  console.error("Migration failed:", error);
  Deno.exit(1);
} finally {
  await closePool();
}
