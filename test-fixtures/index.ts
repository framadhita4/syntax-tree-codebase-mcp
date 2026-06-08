// Barrel re-export — tests that the indexer captures re-exported symbols
export { createUser, getUserById, listUsers, deleteUser } from "./service.js";
export { validateEmail, validateUser, generateUserId } from "./utils.js";
export type { User, PaginatedResult, UserId, UserRole } from "./types.js";
