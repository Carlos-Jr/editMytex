/**
 * Gestão de tokens de agente externo.
 *
 * Só o dono do projeto emite, lista ou revoga tokens. O token em claro aparece
 * uma única vez, na resposta da criação; o banco guarda apenas o hash.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';

import { t } from '@editmytex/shared';

import { createAgentToken, revokeAgentToken } from '../auth/agent-token.js';
import type { Guards } from '../auth/guard.js';
import { listAgentTokens } from '../db/agent-tokens.js';
import type { Config } from '../config.js';
import { notFoundError } from '../http/errors.js';
import { agentTokenCreateSchema } from '../http/schemas.js';
import { parseInput } from '../http/validation.js';
import { currentUser, loadProjectForUser } from './helpers.js';

export interface AgentTokenRoutesDeps {
  db: DatabaseSync;
  config: Config;
  guards: Guards;
}

export function registerAgentTokenRoutes(
  app: FastifyInstance,
  deps: AgentTokenRoutesDeps,
): void {
  const { db, guards } = deps;
  const authenticated = { preHandler: guards.requireUser };

  app.post('/api/projects/:id/agent-tokens', authenticated, async (request, reply) => {
    const user = currentUser(request);
    const { id } = request.params as { id: string };
    const { project } = loadProjectForUser(db, id, user, 'owner');
    const body = parseInput(
      agentTokenCreateSchema,
      request.body,
      t('Dados do token do agente inválidos.'),
    );

    const created = createAgentToken(db, {
      projectId: project.id,
      issuerUserId: user.id,
      agentName: body.agentName,
      model: body.model,
      ...(body.expiresInHours === undefined ? {} : { expiresInHours: body.expiresInHours }),
    });

    return reply.status(201).send(created);
  });

  app.get('/api/projects/:id/agent-tokens', authenticated, async (request) => {
    const user = currentUser(request);
    const { id } = request.params as { id: string };
    const { project } = loadProjectForUser(db, id, user, 'owner');
    return { agentTokens: listAgentTokens(db, project.id) };
  });

  app.delete(
    '/api/projects/:id/agent-tokens/:tokenId',
    authenticated,
    async (request, reply) => {
      const user = currentUser(request);
      const { id, tokenId } = request.params as { id: string; tokenId: string };
      const { project } = loadProjectForUser(db, id, user, 'owner');

      const revoked = revokeAgentToken(db, project.id, tokenId);
      if (!revoked) throw notFoundError(t('Token não encontrado.'));

      return reply.status(204).send();
    },
  );
}
