/**
 * Shared type definitions used across the test fixture mini-project.
 */

export interface User {
  id: string;
  name: string;
  email: string;
  role: "admin" | "user" | "guest";
}

export interface PaginatedResult<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
}

export type UserId = string;

export enum UserRole {
  Admin = "admin",
  User = "user",
  Guest = "guest",
}
