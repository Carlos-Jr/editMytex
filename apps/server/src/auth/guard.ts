import type { DatabaseSync } from 'node:sqlite';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { User } from '@editmytex/shared';

import type { Config } from '../config.js';
import { forbiddenError, unauthorizedError } from '../http/errors.js';
import { resolveSession, sessionTokenFrom } from './sessions.js';
import { resolveAgentToken } from './agent-token.js';
import { t } from '@editmytex/shared';

declare module 'fastify' {
  interface FastifyRequest {
    /** Usuário autenticado; preenchido pelos guards. */
    user: User | null;
    /** Token da sessão atual; preenchido pelos guards. */
    sessionToken: string | null;
    /** Contexto do token Bearer; null em sessões normais. */
    agentToken: {
      projectId: string;
      issuerUserId: string;
      agentName: string;
      model: string;
      tokenId: string;
    } | null;
  }
}

export type Guard = (request: FastifyRequest, _reply: FastifyReply) => Promise<void>;

export interface Guards {
  requireUser: Guard;
  requireAdmin: Guard;
  requireAgent: Guard;
}

/** Extrai o token do cabeçalho `Authorization: Bearer …` (esquema sem caixa). */
function bearerTokenFrom(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match?.[1] ?? null;
}

/**
 * Guard de agentes externos: autentica pelo Bearer token e carrega o
 * usuário-agente do projeto. Devolve uma fábrica porque precisa do banco.
 */
export function requireAgent(db: DatabaseSync): Guard {
  return async (request) => {
    const token = bearerTokenFrom(request.headers.authorization);
    if (!token) throw unauthorizedError();

    const resolved = resolveAgentToken(db, token);
    if (!resolved) throw unauthorizedError();

    request.user = resolved.agentUser;
    request.sessionToken = null;
    request.agentToken = {
      projectId: resolved.projectId,
      issuerUserId: resolved.issuerUserId,
      agentName: resolved.agentName,
      model: resolved.model,
      tokenId: resolved.tokenId,
    };
  };
}

export function createGuards(db: DatabaseSync, _config: Config): Guards {
  const requireUser: Guard = async (request) => {
    const token = sessionTokenFrom(request.cookies);
    if (!token) throw unauthorizedError();

    const user = resolveSession(db, token);
    if (!user) throw unauthorizedError();

    request.user = user;
    request.sessionToken = token;
    request.agentToken = null;
  };

  const requireAdmin: Guard = async (request, reply) => {
    await requireUser(request, reply);
    if (request.user?.role !== 'admin') {
      throw forbiddenError(t('Esta ação é restrita a administradores.'));
    }
  };

  return { requireUser, requireAdmin, requireAgent: requireAgent(db) };
}
