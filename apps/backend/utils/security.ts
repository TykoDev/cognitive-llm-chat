/**
 * Retrieves an environment variable.
 * WARNING: This should only be used for optional variables.
 * For critical variables, use requireEnv().
 */
export function getEnv(key: string): string {
  const value = Deno.env.get(key);
  if (value === undefined) {
    // Log a warning but do not crash. Useful for optional features.
    console.warn(`[Security] Optional environment variable missing: ${key}`);
    return "";
  }
  return value;
}

/**
 * Retrieves a required environment variable.
 * Throws an error if the variable is missing or empty.
 * This enforces the security mandate to fail fast on missing configuration.
 */
export function requireEnv(key: string): string {
    const value = Deno.env.get(key);
    if (!value) {
        throw new Error(`[Security Critical] Missing required environment variable: ${key}`);
    }
    return value;
}

export function getCorsHeaders(): Record<string, string> {
    const origin = Deno.env.get("APP_FRONTEND_ORIGIN") || "http://localhost:4200";
    return {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Thread-ID",
        "Access-Control-Allow-Credentials": "true"
    };
}

