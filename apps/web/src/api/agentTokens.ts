/**
 * Tokens de agente externo.
 *
 * Somente o dono do projeto pode emitir, listar e revogar tokens. O token em
 * claro vem apenas na resposta da criação; depois disso só o hash fica no
 * servidor, por isso a interface precisa mostrá-lo uma única vez.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AgentToken, AgentTokenCreate, AgentTokenCreated } from '@editmytex/shared';
import { request } from './client';
import { queryKeys } from './keys';

const encode = encodeURIComponent;

/** Lista os tokens do projeto (sem o valor em claro, que não é armazenado). */
export function listAgentTokens(projectId: string): Promise<AgentToken[]> {
  return request<{ agentTokens: AgentToken[] }>(
    `/projects/${encode(projectId)}/agent-tokens`,
  ).then((result) => result.agentTokens);
}

/** Emite um token; a resposta traz o valor em claro uma única vez. */
export function createAgentToken(
  projectId: string,
  input: AgentTokenCreate,
): Promise<AgentTokenCreated> {
  return request<AgentTokenCreated>(`/projects/${encode(projectId)}/agent-tokens`, {
    method: 'POST',
    json: input,
  });
}

/** Revoga um token; o agente perde o acesso imediatamente. */
export function revokeAgentToken(projectId: string, tokenId: string): Promise<void> {
  return request<void>(
    `/projects/${encode(projectId)}/agent-tokens/${encode(tokenId)}`,
    { method: 'DELETE' },
  );
}

export const agentTokensApi = {
  list: listAgentTokens,
  create: createAgentToken,
  revoke: revokeAgentToken,
};

export function useAgentTokens(projectId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: queryKeys.agentTokens(projectId ?? ''),
    queryFn: () => listAgentTokens(projectId ?? ''),
    enabled: Boolean(projectId) && enabled,
  });
}

export function useCreateAgentToken(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: AgentTokenCreate) => createAgentToken(projectId, input),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: queryKeys.agentTokens(projectId) }),
  });
}

export function useRevokeAgentToken(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (tokenId: string) => revokeAgentToken(projectId, tokenId),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: queryKeys.agentTokens(projectId) }),
  });
}
