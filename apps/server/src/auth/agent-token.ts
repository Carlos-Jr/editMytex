import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { AgentToken, AgentTokenCreated } from '@editmytex/shared';

import {
  findAgentTokenByHash,
  insertAgentToken,
  revokeAgentToken as revokeStoredAgentToken,
} from '../db/agent-tokens.js';
import { withTransaction } from '../db/index.js';
import { insertMember } from '../db/members.js';
import { findUserById, insertUser, type UserRecord } from '../db/users.js';
import { validationError } from '../http/errors.js';
import { DUMMY_PASSWORD_HASH } from './password.js';

const MAX_LABEL_LENGTH = 200;
const DEFAULT_EXPIRES_IN_HOURS = 24;
const MIN_EXPIRES_IN_HOURS = 1;
const MAX_EXPIRES_IN_HOURS = 720;
const HOUR_MS = 60 * 60 * 1000;

export interface CreateAgentTokenInput {
  projectId: string;
  /** Usuário humano autenticado que está emitindo o token. */
  issuerUserId: string;
  agentName: string;
  model: string;
  /** Validade em horas: 1 a 720 (padrão 24). */
  expiresInHours?: number;
}

/** Usuário-agente carregado ao resolver um token Bearer. */
export interface ResolvedAgentToken {
  agentUser: UserRecord;
  projectId: string;
  issuerUserId: string;
  agentName: string;
  model: string;
  tokenId: string;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function requireLabel(value: string, field: string): string {
  const label = value.trim();
  if (label.length === 0) {
    throw validationError(`${field} é obrigatório.`);
  }
  if (label.length > MAX_LABEL_LENGTH) {
    throw validationError(`${field} deve ter no máximo ${MAX_LABEL_LENGTH} caracteres.`);
  }
  return label;
}

function requireExpiresInHours(value: number | undefined): number {
  if (value === undefined) return DEFAULT_EXPIRES_IN_HOURS;
  if (
    !Number.isFinite(value) ||
    value < MIN_EXPIRES_IN_HOURS ||
    value > MAX_EXPIRES_IN_HOURS
  ) {
    throw validationError(
      `A validade deve estar entre ${MIN_EXPIRES_IN_HOURS} e ${MAX_EXPIRES_IN_HOURS} horas.`,
    );
  }
  return value;
}

/**
 * Cria o usuário-agente, associa-o ao projeto como editor e emite o token.
 *
 * O token em claro só aparece no retorno; o banco guarda apenas o SHA-256.
 * O id do token é o id do usuário-agente: o esquema de `agent_tokens` guarda
 * só o emissor em `user_id`, então esse vínculo permite resolver o agente sem
 * uma coluna extra.
 */
export function createAgentToken(
  db: DatabaseSync,
  input: CreateAgentTokenInput,
): AgentTokenCreated {
  const agentName = requireLabel(input.agentName, 'O nome do agente');
  const model = requireLabel(input.model, 'O modelo');
  const expiresInHours = requireExpiresInHours(input.expiresInHours);

  return withTransaction(db, () => {
    const createdAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + expiresInHours * HOUR_MS).toISOString();

    const agentUser = insertUser(db, {
      username: `agent:${randomUUID()}`,
      displayName: `${model} via ${agentName}`,
      role: 'user',
      passwordHash: DUMMY_PASSWORD_HASH,
      passwordSalt: randomBytes(16).toString('hex'),
      isAgent: true,
    });

    insertMember(db, {
      projectId: input.projectId,
      user: {
        id: agentUser.id,
        username: agentUser.username,
        displayName: agentUser.displayName,
      },
      role: 'editor',
    });

    const token = randomBytes(32).toString('base64url');
    insertAgentToken(db, {
      id: agentUser.id,
      tokenHash: hashToken(token),
      projectId: input.projectId,
      userId: input.issuerUserId,
      agentName,
      model,
      createdAt,
      expiresAt,
    });

    const issuer = findUserById(db, input.issuerUserId);
    const agentToken: AgentToken = {
      id: agentUser.id,
      projectId: input.projectId,
      agentName,
      model,
      agentUserId: agentUser.id,
      createdAt,
      expiresAt,
      revokedAt: null,
      issuerName: issuer?.displayName ?? '',
    };

    return { token, agentToken };
  });
}

/** Resolve um Bearer token ativo para o usuário-agente e o projeto do token. */
export function resolveAgentToken(
  db: DatabaseSync,
  token: string,
): ResolvedAgentToken | null {
  const found = findAgentTokenByHash(db, hashToken(token));
  if (!found) return null;
  if (found.revokedAt !== null) return null;

  const expiresAt = Date.parse(found.expiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;

  const agentUser = findUserById(db, found.agentUserId);
  if (!agentUser) return null;

  return {
    agentUser,
    projectId: found.projectId,
    issuerUserId: found.issuerUserId,
    agentName: found.agentName,
    model: found.model,
    tokenId: found.id,
  };
}

/** Revoga um token do projeto; devolve o token atualizado ou null. */
export function revokeAgentToken(
  db: DatabaseSync,
  projectId: string,
  tokenId: string,
): AgentToken | null {
  return revokeStoredAgentToken(db, projectId, tokenId);
}
