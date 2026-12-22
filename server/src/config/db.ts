import { Pool } from "pg";
import dotenv from "dotenv";

dotenv.config();

const databaseUrl = process.env.DATABASE_URL?.trim();

export const pool = new Pool(
  databaseUrl
    ? {
        // Render's internal Postgres URL is preferred for services in the same region.
        connectionString: databaseUrl,
      }
    : {
        // Existing local-development configuration.
        host: process.env.DB_HOST || "localhost",
        port: Number(process.env.DB_PORT || 5432),
        database: process.env.DB_NAME,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
      }
);

pool.on("error", (error) => {
  console.error("Unexpected database error:", error);
});
