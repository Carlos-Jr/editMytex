import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { User, UserRole } from '@editmytex/shared';

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  role: string;
  password_hash: string;
  password_salt: string;
  created_at: string;
  is_agent: number;
}

export interface UserRecord extends User {
  passwordHash: string;
  passwordSalt: string;
}

const USER_COLUMNS =
  'id, username, display_name, role, password_hash, password_salt, created_at, is_agent';

function toUser(row: UserRow): User {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role === 'admin' ? 'admin' : 'user',
    createdAt: row.created_at,
    isAgent: Boolean(row.is_agent),
  };
}

function toRecord(row: UserRow): UserRecord {
  return {
    ...toUser(row),
    passwordHash: row.password_hash,
    passwordSalt: row.password_salt,
  };
}

export function listUsers(db: DatabaseSync): User[] {
  const rows = db
    .prepare(
      `SELECT ${USER_COLUMNS} FROM users WHERE is_agent = 0 ORDER BY username COLLATE NOCASE ASC`,
    )
    .all() as unknown as UserRow[];
  return rows.map(toUser);
}

export function countUsers(db: DatabaseSync): number {
  const row = db.prepare('SELECT COUNT(*) AS total FROM users').get() as { total: number };
  return Number(row.total);
}

export function countAdmins(db: DatabaseSync): number {
  const row = db
    .prepare("SELECT COUNT(*) AS total FROM users WHERE role = 'admin'")
    .get() as { total: number };
  return Number(row.total);
}

export function findUserById(db: DatabaseSync, id: string): UserRecord | null {
  const row = db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).get(id) as
    | UserRow
    | undefined;
  return row ? toRecord(row) : null;
}

export function findUserByUsername(db: DatabaseSync, username: string): UserRecord | null {
  const row = db
    .prepare(
      `SELECT ${USER_COLUMNS} FROM users WHERE username = ? COLLATE NOCASE AND is_agent = 0`,
    )
    .get(username) as UserRow | undefined;
  return row ? toRecord(row) : null;
}

export interface InsertUserInput {
  username: string;
  displayName: string;
  role: UserRole;
  passwordHash: string;
  passwordSalt: string;
  isAgent?: boolean;
}

export function insertUser(db: DatabaseSync, input: InsertUserInput): UserRecord {
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO users
       (id, username, display_name, role, password_hash, password_salt, created_at, is_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.username,
    input.displayName,
    input.role,
    input.passwordHash,
    input.passwordSalt,
    createdAt,
    input.isAgent ? 1 : 0,
  );
  return {
    id,
    username: input.username,
    displayName: input.displayName,
    role: input.role,
    createdAt,
    isAgent: Boolean(input.isAgent),
    passwordHash: input.passwordHash,
    passwordSalt: input.passwordSalt,
  };
}

export interface UpdateUserInput {
  displayName?: string;
  role?: UserRole;
  passwordHash?: string;
  passwordSalt?: string;
}

export function updateUser(
  db: DatabaseSync,
  id: string,
  patch: UpdateUserInput,
): UserRecord | null {
  const assignments: string[] = [];
  const values: string[] = [];

  if (patch.displayName !== undefined) {
    assignments.push('display_name = ?');
    values.push(patch.displayName);
  }
  if (patch.role !== undefined) {
    assignments.push('role = ?');
    values.push(patch.role);
  }
  if (patch.passwordHash !== undefined && patch.passwordSalt !== undefined) {
    assignments.push('password_hash = ?', 'password_salt = ?');
    values.push(patch.passwordHash, patch.passwordSalt);
  }

  if (assignments.length > 0) {
    db.prepare(`UPDATE users SET ${assignments.join(', ')} WHERE id = ?`).run(...values, id);
  }
  return findUserById(db, id);
}

export function deleteUser(db: DatabaseSync, id: string): boolean {
  const result = db.prepare('DELETE FROM users WHERE id = ?').run(id);
  return Number(result.changes) > 0;
}

/** Remove a senha e o salt antes de devolver o usuário pela API. */
export function toPublicUser(user: UserRecord): User {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    createdAt: user.createdAt,
    isAgent: user.isAgent ?? false,
  };
}
