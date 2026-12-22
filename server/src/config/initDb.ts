import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pool } from "./db.js";

export async function initializeDatabase(): Promise<void> {
  const schemaPath = resolve(process.cwd(), "src", "db", "schema.sql");
  const schema = await readFile(schemaPath, "utf8");

  await pool.query(schema);
  console.log("Mirro PostgreSQL schema is ready.");
}
