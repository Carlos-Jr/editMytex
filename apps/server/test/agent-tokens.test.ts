import { createHash } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Project } from '@editmytex/shared';

import {
  createAgentToken,
  resolveAgentToken,
  revokeAgentToken,
} from '../src/auth/agent-token.js';
import { createGuards } from '../src/auth/guard.js';
import { listAgentTokens } from '../src/db/agent-tokens.js';
import { findMember, listMembers } from '../src/db/members.js';
import {
  countUsers,
  findUserById,
  findUserByUsername,
  listUsers,
  type UserRecord,
} from '../src/db/users.js';
import {
  createProject,
  createTestContext,
  login,
  type TestContext,
} from './helpers.js';

describe('tokens de agente externo', () => {
  let context: TestContext;
  let project: Project;
  let issuer: UserRecord;

  beforeEach(async () => {
    context = await createTestContext();
    const { cookie } = await login(context.app);
    project = await createProject(context.app, cookie);
    const found = findUserByUsername(context.db, 'admin');
    if (!found) throw new Error('Usuário de teste não encontrado.');
    issuer = found;
  });

  afterEach(async () => {
    await context.close();
  });

  function issue(agentName = 'Qwen Code', model = 'Qwen 4.8Max', expiresInHours?: number) {
    return createAgentToken(context.db, {
      projectId: project.id,
      issuerUserId: issuer.id,
      agentName,
      model,
      ...(expiresInHours === undefined ? {} : { expiresInHours }),
    });
  }

  it('cria o token em claro e o usuário-agente ligado ao projeto', () => {
    const created = issue();

    expect(created.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(created.agentToken).toMatchObject({
      projectId: project.id,
      agentName: 'Qwen Code',
      model: 'Qwen 4.8Max',
      issuerName: issuer.displayName,
      revokedAt: null,
    });
    expect(created.agentToken.agentUserId).toBe(created.agentToken.id);

    const row = context.db
      .prepare('SELECT token_hash, user_id, project_id FROM agent_tokens WHERE id = ?')
      .get(created.agentToken.id) as
      | { token_hash: string; user_id: string; project_id: string }
      | undefined;
    expect(row).toBeDefined();
    // Só o hash é guardado; o token em claro nunca vai para o banco.
    expect(row?.token_hash).toBe(createHash('sha256').update(created.token).digest('hex'));
    expect(row?.token_hash).not.toBe(created.token);
    expect(row?.user_id).toBe(issuer.id);
    expect(row?.project_id).toBe(project.id);

    const agentUser = findUserById(context.db, created.agentToken.agentUserId);
    expect(agentUser).not.toBeNull();
    expect(agentUser?.isAgent).toBe(true);
    expect(agentUser?.username).toMatch(/^agent:/);
    expect(agentUser?.displayName).toBe('Qwen 4.8Max via Qwen Code');
    expect(agentUser?.role).toBe('user');

    const membership = findMember(context.db, project.id, created.agentToken.agentUserId);
    expect(membership?.role).toBe('editor');

    const expiresIn = Date.parse(created.agentToken.expiresAt) - Date.now();
    expect(expiresIn).toBeGreaterThan(23 * 60 * 60 * 1000);
    expect(expiresIn).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
  });

  it('lista tokens sem o token em claro e revoga pelo identificador', () => {
    const created = issue();

    const tokens = listAgentTokens(context.db, project.id);
    expect(tokens).toHaveLength(1);
    const listed = tokens[0];
    expect(listed).toMatchObject({
      id: created.agentToken.id,
      projectId: project.id,
      agentName: 'Qwen Code',
      model: 'Qwen 4.8Max',
      agentUserId: created.agentToken.agentUserId,
      issuerName: issuer.displayName,
      revokedAt: null,
    });
    expect(listed).not.toHaveProperty('token');
    expect(JSON.stringify(listed)).not.toContain(created.token);

    const revoked = revokeAgentToken(context.db, project.id, created.agentToken.id);
    expect(revoked).not.toBeNull();
    expect(revoked?.revokedAt).toBeTruthy();

    const after = listAgentTokens(context.db, project.id);
    expect(after[0]?.revokedAt).toBe(revoked?.revokedAt);

    expect(revokeAgentToken(context.db, project.id, 'inexistente')).toBeNull();
  });

  it('resolve apenas tokens existentes, ativos e não expirados', () => {
    const created = issue();

    const resolved = resolveAgentToken(context.db, created.token);
    expect(resolved).not.toBeNull();
    expect(resolved?.agentUser.id).toBe(created.agentToken.agentUserId);
    expect(resolved?.agentUser.isAgent).toBe(true);
    expect(resolved?.projectId).toBe(project.id);
    expect(resolved?.issuerUserId).toBe(issuer.id);
    expect(resolved?.agentName).toBe('Qwen Code');
    expect(resolved?.model).toBe('Qwen 4.8Max');
    expect(resolved?.tokenId).toBe(created.agentToken.id);

    expect(resolveAgentToken(context.db, 'token-que-nao-existe')).toBeNull();

    const expired = issue('Outro Agente', 'Outro Modelo', 1);
    context.db
      .prepare('UPDATE agent_tokens SET expires_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 1000).toISOString(), expired.agentToken.id);
    expect(resolveAgentToken(context.db, expired.token)).toBeNull();

    revokeAgentToken(context.db, project.id, created.agentToken.id);
    expect(resolveAgentToken(context.db, created.token)).toBeNull();
  });

  it('mantém o usuário-agente fora da administração e da lista de membros', () => {
    const created = issue();
    const agentUserId = created.agentToken.agentUserId;

    expect(listUsers(context.db).map((user) => user.id)).not.toContain(agentUserId);
    expect(countUsers(context.db)).toBe(2); // admin + agente

    const members = listMembers(context.db, project.id);
    expect(members.map((member) => member.userId)).not.toContain(agentUserId);
    expect(members[0]?.role).toBe('owner');

    const agent = findUserById(context.db, agentUserId);
    expect(agent).not.toBeNull();
    expect(findUserByUsername(context.db, agent?.username ?? '')).toBeNull();
  });

  it('valida nome, modelo e validade do token', () => {
    expect(() => issue('  ', 'Modelo')).toThrow();
    expect(() => issue('Agente', 'x'.repeat(201))).toThrow();
    expect(() => issue('Agente', 'Modelo', 0)).toThrow();
    expect(() => issue('Agente', 'Modelo', 721)).toThrow();
  });

  it('autentica o guard requireAgent pelo cabeçalho Bearer', async () => {
    const created = issue();
    const guards = createGuards(context.db, context.config);

    const request = {
      headers: { authorization: `Bearer ${created.token}` },
      cookies: {},
    } as unknown as FastifyRequest;
    await guards.requireAgent(request, {} as FastifyReply);

    expect(request.user?.id).toBe(created.agentToken.agentUserId);
    expect(request.sessionToken).toBeNull();
    expect(request.agentToken).toEqual({
      projectId: project.id,
      issuerUserId: issuer.id,
      agentName: 'Qwen Code',
      model: 'Qwen 4.8Max',
      tokenId: created.agentToken.id,
    });

    // O esquema do cabeçalho não diferencia maiúsculas de minúsculas.
    const lowerCase = {
      headers: { authorization: `bearer ${created.token}` },
      cookies: {},
    } as unknown as FastifyRequest;
    await createGuards(context.db, context.config).requireAgent(lowerCase, {} as FastifyReply);
    expect(lowerCase.user?.id).toBe(created.agentToken.agentUserId);

    const invalid = {
      headers: { authorization: 'Bearer invalido' },
      cookies: {},
    } as unknown as FastifyRequest;
    await expect(
      createGuards(context.db, context.config).requireAgent(invalid, {} as FastifyReply),
    ).rejects.toMatchObject({ statusCode: 401 });
  });
});
