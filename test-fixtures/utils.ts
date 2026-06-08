import type { User, UserId } from "./types.js";

/**
 * Validates that a string is a non-empty email address.
 */
export function validateEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/**
 * Validates a User object, returning a list of validation errors.
 * Returns an empty array if the user is valid.
 */
export function validateUser(user: Partial<User>): string[] {
  const errors: string[] = [];

  if (!user.id || user.id.trim().length === 0) {
    errors.push("id is required");
  }
  if (!user.name || user.name.trim().length === 0) {
    errors.push("name is required");
  }
  if (!user.email || !validateEmail(user.email)) {
    errors.push("a valid email is required");
  }
  if (!user.role) {
    errors.push("role is required");
  }

  return errors;
}

/**
 * Generates a deterministic user ID from an email address.
 */
export const generateUserId = (email: string): UserId => {
  // Simple hash for test purposes
  let hash = 0;
  for (let i = 0; i < email.length; i++) {
    hash = (hash << 5) - hash + email.charCodeAt(i);
    hash |= 0;
  }
  return `user_${Math.abs(hash).toString(16)}`;
};
