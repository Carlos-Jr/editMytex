import type { DatabaseSync } from 'node:sqlite';
import type { ProjectMember, ProjectRole, User } from '@editmytex/shared';

interface MemberRow {
  user_id: string;
  username: string;
  display_name: string;
  role: string;
}

const MEMBER_COLUMNS = 'u.id AS user_id, u.username, u.display_name';

function toMember(row: MemberRow): ProjectMember {
  return {
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name,
    role: row.role === 'editor' ? 'editor' : row.role === 'owner' ? 'owner' : 'reviewer',
  };
}

/** Membros do projeto, incluindo o dono (primeiro da lista). */
export function listMembers(db: DatabaseSync, projectId: string): ProjectMember[] {
  const rows = db
    .prepare(
      `SELECT ${MEMBER_COLUMNS}, 'owner' AS role
         FROM projects p
         JOIN users u ON u.id = p.user_id
        WHERE p.id = ? AND u.is_agent = 0
        UNION ALL
       SELECT ${MEMBER_COLUMNS}, m.role
         FROM project_members m
         JOIN users u ON u.id = m.user_id
        WHERE m.project_id = ? AND u.is_agent = 0`,
    )
    .all(projectId, projectId) as unknown as MemberRow[];

  return rows
    .map(toMember)
    .sort((a, b) => {
      if (a.role === 'owner' && b.role !== 'owner') return -1;
      if (b.role === 'owner' && a.role !== 'owner') return 1;
      return a.displayName.localeCompare(b.displayName, 'pt-BR');
    });
}

export function findMember(
  db: DatabaseSync,
  projectId: string,
  userId: string,
): ProjectMember | null {
  const owner = db
    .prepare(
      `SELECT ${MEMBER_COLUMNS}, 'owner' AS role
         FROM projects p
         JOIN users u ON u.id = p.user_id
        WHERE p.id = ? AND p.user_id = ?`,
    )
    .get(projectId, userId) as MemberRow | undefined;
  if (owner) return toMember(owner);

  const row = db
    .prepare(
      `SELECT ${MEMBER_COLUMNS}, m.role
         FROM project_members m
         JOIN users u ON u.id = m.user_id
        WHERE m.project_id = ? AND m.user_id = ?`,
    )
    .get(projectId, userId) as MemberRow | undefined;
  return row ? toMember(row) : null;
}

export interface InsertMemberInput {
  projectId: string;
  user: Pick<User, 'id' | 'username' | 'displayName'>;
  role: Exclude<ProjectRole, 'owner'>;
}

export function insertMember(db: DatabaseSync, input: InsertMemberInput): ProjectMember {
  db.prepare(
    `INSERT INTO project_members (project_id, user_id, role, created_at) VALUES (?, ?, ?, ?)`,
  ).run(input.projectId, input.user.id, input.role, new Date().toISOString());

  return {
    userId: input.user.id,
    username: input.user.username,
    displayName: input.user.displayName,
    role: input.role,
  };
}

export function updateMemberRole(
  db: DatabaseSync,
  projectId: string,
  userId: string,
  role: Exclude<ProjectRole, 'owner'>,
): void {
  db.prepare('UPDATE project_members SET role = ? WHERE project_id = ? AND user_id = ?').run(
    role,
    projectId,
    userId,
  );
}

export function deleteMember(db: DatabaseSync, projectId: string, userId: string): boolean {
  const result = db
    .prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?')
    .run(projectId, userId);
  return Number(result.changes) > 0;
}
