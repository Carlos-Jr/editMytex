import type { DatabaseSync } from 'node:sqlite';
import type { AgentToken } from '@editmytex/shared';

interface AgentTokenListRow {
  id: string;
  project_id: string;
  agent_name: string;
  model: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  agent_user_id: string;
  issuer_name: string | null;
}

interface AgentTokenLookupRow {
  id: string;
  project_id: string;
  user_id: string;
  agent_name: string;
  model: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  agent_user_id: string;
  display_name: string | null;
}

/**
 * Linha do token já resolvida: o emissor é sempre `agent_tokens.user_id`.
 *
 * O esquema prescrito não tem uma coluna separada para o usuário-agente. Para
 * manter o vínculo sem alterar a tabela, o `id` do token é o mesmo `id` do
 * usuário-agente criado junto com ele (ver `auth/agent-token.ts`); assim o
 * token sempre aponta para o usuário que assina o histórico.
 */
export interface AgentTokenLookup {
  id: string;
  projectId: string;
  issuerUserId: string;
  agentUserId: string;
  agentName: string;
  model: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  agentDisplayName: string | null;
}

export interface InsertAgentTokenInput {
  id: string;
  tokenHash: string;
  projectId: string;
  /** Usuário humano que emitiu o token. */
  userId: string;
  agentName: string;
  model: string;
  createdAt?: string;
  expiresAt: string;
}

const TOKEN_COLUMNS = `
  t.id, t.project_id, t.agent_name, t.model, t.created_at, t.expires_at, t.revoked_at,
  t.id AS agent_user_id, i.display_name AS issuer_name`;

function toAgentToken(row: AgentTokenListRow): AgentToken {
  return {
    id: row.id,
    projectId: row.project_id,
    agentName: row.agent_name,
    model: row.model,
    agentUserId: row.agent_user_id,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    issuerName: row.issuer_name ?? '',
  };
}

export function insertAgentToken(db: DatabaseSync, input: InsertAgentTokenInput): void {
  db.prepare(
    `INSERT INTO agent_tokens
       (id, token_hash, project_id, user_id, agent_name, model, created_at, expires_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
  ).run(
    input.id,
    input.tokenHash,
    input.projectId,
    input.userId,
    input.agentName,
    input.model,
    input.createdAt ?? new Date().toISOString(),
    input.expiresAt,
  );
}

/** Procura pelo hash SHA-256 do token (nunca pelo token em claro). */
export function findAgentTokenByHash(
  db: DatabaseSync,
  tokenHash: string,
): AgentTokenLookup | null {
  const row = db
    .prepare(
      `SELECT t.id, t.project_id, t.user_id, t.agent_name, t.model, t.created_at,
              t.expires_at, t.revoked_at, t.id AS agent_user_id,
              a.display_name AS display_name
         FROM agent_tokens t
         LEFT JOIN users a ON a.id = t.id
        WHERE t.token_hash = ?`,
    )
    .get(tokenHash) as AgentTokenLookupRow | undefined;

  if (!row) return null;
  return {
    id: row.id,
    projectId: row.project_id,
    issuerUserId: row.user_id,
    agentUserId: row.agent_user_id,
    agentName: row.agent_name,
    model: row.model,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    agentDisplayName: row.display_name,
  };
}

export function listAgentTokens(db: DatabaseSync, projectId: string): AgentToken[] {
  const rows = db
    .prepare(
      `SELECT ${TOKEN_COLUMNS}
         FROM agent_tokens t
         LEFT JOIN users i ON i.id = t.user_id
        WHERE t.project_id = ?
        ORDER BY t.created_at DESC, t.rowid DESC`,
    )
    .all(projectId) as unknown as AgentTokenListRow[];
  return rows.map(toAgentToken);
}

function findAgentToken(db: DatabaseSync, projectId: string, tokenId: string): AgentToken | null {
  const row = db
    .prepare(
      `SELECT ${TOKEN_COLUMNS}
         FROM agent_tokens t
         LEFT JOIN users i ON i.id = t.user_id
        WHERE t.project_id = ? AND t.id = ?`,
    )
    .get(projectId, tokenId) as AgentTokenListRow | undefined;
  return row ? toAgentToken(row) : null;
}

export function revokeAgentToken(
  db: DatabaseSync,
  projectId: string,
  tokenId: string,
): AgentToken | null {
  const result = db
    .prepare('UPDATE agent_tokens SET revoked_at = ? WHERE project_id = ? AND id = ?')
    .run(new Date().toISOString(), projectId, tokenId);
  if (Number(result.changes) === 0) return null;
  return findAgentToken(db, projectId, tokenId);
}

/** Remove tokens expirados (limpeza opcional; a revogação não remove linhas). */
export function deleteExpiredAgentTokens(db: DatabaseSync, now = new Date()): number {
  const result = db
    .prepare('DELETE FROM agent_tokens WHERE expires_at <= ?')
    .run(now.toISOString());
  return Number(result.changes);
}
