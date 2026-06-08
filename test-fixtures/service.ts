import type { User, PaginatedResult } from "./types.js";
import { validateUser, generateUserId } from "./utils.js";

// Simulated in-memory database
const users: Map<string, User> = new Map();

/**
 * Creates a new user after validating input.
 * Throws if validation fails.
 */
export async function createUser(input: Omit<User, "id">): Promise<User> {
  const errors = validateUser(input);
  if (errors.length > 0) {
    throw new Error(`Invalid user data: ${errors.join(", ")}`);
  }

  const id = generateUserId(input.email);
  const user: User = { id, ...input };
  users.set(id, user);
  return user;
}

/**
 * Retrieves a user by ID. Returns undefined if not found.
 */
export async function getUserById(id: string): Promise<User | undefined> {
  return users.get(id);
}

/**
 * Lists all users with basic pagination support.
 */
export async function listUsers(
  page = 1,
  pageSize = 20,
): Promise<PaginatedResult<User>> {
  const all = Array.from(users.values());
  const start = (page - 1) * pageSize;
  const data = all.slice(start, start + pageSize);
  return { data, total: all.length, page, pageSize };
}

/**
 * Deletes a user by ID. Returns true if the user existed.
 */
export const deleteUser = async (id: string): Promise<boolean> => {
  return users.delete(id);
};
