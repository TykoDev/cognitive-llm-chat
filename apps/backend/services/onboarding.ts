import { getPool } from "./postgres.ts";
import { kv } from "./db.ts";

export interface OnboardingRequest {
  firstName: string;
  lastName: string;
  email: string;
}

export interface OnboardingUser {
  id: string;
  firstName: string;
  lastName: string;
  name: string;
  email: string;
  role: "admin";
  createdAt: number;
}

/**
 * Check if any user has been registered (system has been onboarded).
 */
export async function isOnboarded(): Promise<boolean> {
  const sql = await getPool();
  const [row] = await sql`SELECT COUNT(*) as count FROM users`;
  return parseInt(row.count) > 0;
}

/**
 * Get the sole registered user, or null if not onboarded.
 */
export async function getUser(): Promise<OnboardingUser | null> {
  const sql = await getPool();
  const [row] = await sql`SELECT * FROM users LIMIT 1`;
  if (!row) return null;
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    name: row.name,
    email: row.email,
    role: "admin",
    createdAt: new Date(row.created_at).getTime(),
  };
}

/**
 * Register the sole user (onboarding). Fails if user already exists.
 */
export async function registerUser(data: OnboardingRequest): Promise<{
  user: OnboardingUser;
  token: string;
}> {
  const sql = await getPool();

  // Prevent duplicate registration
  const existing = await isOnboarded();
  if (existing) throw new Error("System already onboarded");

  // Validate input
  if (!data.firstName?.trim()) throw new Error("First name is required");
  if (!data.lastName?.trim()) throw new Error("Last name is required");
  if (!data.email?.trim() || !data.email.includes("@")) throw new Error("Valid email is required");

  // Create user
  const [row] = await sql`
    INSERT INTO users (first_name, last_name, email, role)
    VALUES (${data.firstName.trim()}, ${data.lastName.trim()}, ${data.email.trim()}, 'admin')
    RETURNING *
  `;

  // Create non-expiring session
  const sessionId = crypto.randomUUID();
  await sql`
    INSERT INTO sessions (id, user_id, expires_at)
    VALUES (${sessionId}, ${row.id}, NULL)
  `;

  const user: OnboardingUser = {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    name: row.name,
    email: row.email,
    role: "admin",
    createdAt: new Date(row.created_at).getTime(),
  };

  // Also store in KV for fast lookup
  await kv.set(["sessions", sessionId], {
    id: sessionId,
    userId: row.id,
    user,
    expiresAt: null, // Never expires
  });

  return {
    user,
    token: sessionId,
  };
}

/**
 * Validate a session token and return the user.
 */
export async function validateSession(token: string): Promise<OnboardingUser | null> {
  // Check KV first (fast path)
  const kvResult = await kv.get<{ user: OnboardingUser }>(["sessions", token]);
  if (kvResult.value) {
    return kvResult.value.user;
  }

  // Fallback to PostgreSQL
  const sql = await getPool();
  const [session] = await sql`
    SELECT s.id, u.*
    FROM sessions s
    JOIN users u ON s.user_id = u.id
    WHERE s.id = ${token}
      AND (s.expires_at IS NULL OR s.expires_at > NOW())
  `;

  if (!session) return null;

  return {
    id: session.id,
    firstName: session.first_name,
    lastName: session.last_name,
    name: session.name,
    email: session.email,
    role: "admin",
    createdAt: new Date(session.created_at).getTime(),
  };
}

/**
 * Auto-login the sole registered user (for local single-user mode).
 */
export async function autoLoginUser(): Promise<{ user: OnboardingUser; token: string }> {
  const user = await getUser();
  if (!user) throw new Error("System not onboarded");

  const sql = await getPool();
  // Create non-expiring session
  const sessionId = crypto.randomUUID();
  await sql`
    INSERT INTO sessions (id, user_id, expires_at)
    VALUES (${sessionId}, ${user.id}, NULL)
  `;

  await kv.set(["sessions", sessionId], {
    id: sessionId,
    userId: user.id,
    user,
    expiresAt: null, // Never expires
  });

  return { user, token: sessionId };
}
