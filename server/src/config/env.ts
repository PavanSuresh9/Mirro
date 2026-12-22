import dotenv from "dotenv";

dotenv.config();

const configuredJwtSecret = process.env.JWT_SECRET?.trim();

if (process.env.NODE_ENV === "production" && !configuredJwtSecret) {
  throw new Error("JWT_SECRET must be set in production.");
}

// Local development fallback only. Production cannot start with this value.
export const JWT_SECRET =
  configuredJwtSecret || "mirro-development-secret";

export const CLIENT_URL = process.env.CLIENT_URL?.trim() || "";
