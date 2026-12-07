import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  contentHash,
  type Acronym,
  type Chapter,
  type ChapterSummary,
  type DocNode,
  type ImageAsset,
  type Project,
  type ProjectCommit,
  type ProjectMember,
  type User,
} from '@editmytex/shared';

import { createAgentToken } from '../src/auth/agent-token.js';
import { findUserByUsername, type UserRecord } from '../src/db/users.js';
import { PresenceRegistry } from '../src/presence/index.js';
import {
  PNG_1X1,
  buildMultipart,
  createProject,
  createTestContext,
  login,
  type TestContext,
} from './helpers.js';

interface ChapterResponse {
  chapter: Chapter;
}

interface EditResponse {
  chapter: Chapter;
  commit: ProjectCommit | null;
}

interface ConflictResponse {
  error: string;
  message: string;
  chapter: Chapter;
}

interface ImageResponse {
  image: ImageAsset;
  commit: ProjectCommit | null;
}

const AGENT_NAME = 'Agente de teste';
const MODEL = 'Modelo de teste';
const AGENT_DISPLAY_NAME = `${MODEL} via ${AGENT_NAME}`;

function textOf(node: DocNode): string {
  if (typeof node.text === 'string') return node.text;
  return (node.content ?? []).map(textOf).join(' ');
}

function documentText(chapter: Chapter): string {
  return textOf(chapter.content);
}

function findNode(node: DocNode, type: string): DocNode | null {
  if (node.type === type) return node;
  for (const child of node.content ?? []) {
    const found = findNode(child, type);
    if (found) return found;
  }
  return null;
}

describe('rotas do agente externo', () => {
  let context: TestContext;
  let cookie: string;
  let project: Project;
  let issuer: UserRecord;
  let token: string;
  let chapterId: string;

  const clock = { current: 1_000_000 };
  let presence: PresenceRegistry;

  async function call(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    url: string,
    payload?: unknown,
  ) {
    return context.app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${token}` },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  }

  beforeEach(async () => {
    presence = new PresenceRegistry({ now: () => clock.current });
    context = await createTestContext({}, { presence });
    ({ cookie } = await login(context.app));
    project = await createProject(context.app, cookie);

    const found = findUserByUsername(context.db, 'admin');
    if (!found) throw new Error('Usuário de teste não encontrado.');
    issuer = found;

    const created = createAgentToken(context.db, {
      projectId: project.id,
      issuerUserId: issuer.id,
      agentName: AGENT_NAME,
      model: MODEL,
    });
    token = created.token;

    // Capítulo controlado, com duas seções e âncoras de texto previsíveis.
    const body = [
      '## Seção A',
      '',
      'Texto inicial da seção A.',
      '',
      '## Seção B',
      '',
      'Texto inicial da seção B.',
    ].join('\n');

    const response = await call('POST', '/api/agent/chapters', {
      title: 'Capítulo do agente',
      content: body,
      format: 'markdown',
    });
    expect(response.statusCode).toBe(201);
    chapterId = response.json<ChapterResponse>().chapter.id;
  });

  afterEach(async () => {
    await context.close();
  });

  it('devolve o projeto do token e os capítulos', async () => {
    const overview = await call('GET', '/api/agent');
    expect(overview.statusCode).toBe(200);
    const overviewBody = overview.json<{ project: Project; chapters: ChapterSummary[] }>();
    expect(overviewBody.project.id).toBe(project.id);
    expect(overviewBody.chapters.map((chapter) => chapter.id)).toContain(chapterId);

    const list = await call('GET', '/api/agent/chapters');
    expect(list.statusCode).toBe(200);
    const chapters = list.json<{ chapters: Chapter[] }>().chapters;
    const found = chapters.find((chapter) => chapter.id === chapterId);
    expect(found?.content.type).toBe('doc');
  });

  it('lê um capítulo e responde 404 para um inexistente', async () => {
    const response = await call('GET', `/api/agent/chapters/${chapterId}`);
    expect(response.statusCode).toBe(200);
    expect(response.json<ChapterResponse>().chapter.id).toBe(chapterId);

    const missing = await call('GET', '/api/agent/chapters/nao-existe');
    expect(missing.statusCode).toBe(404);
  });

  it('insere parágrafo depois de uma âncora e no fim de uma seção', async () => {
    const anchored = await call('POST', `/api/agent/chapters/${chapterId}/paragraphs`, {
      content: 'Parágrafo inserido depois da âncora.',
      format: 'markdown',
      after: 'Texto inicial da seção A.',
    });
    expect(anchored.statusCode).toBe(200);
    const anchoredBody = anchored.json<EditResponse>();
    expect(anchoredBody.commit?.authorName).toBe(AGENT_DISPLAY_NAME);
    expect(anchoredBody.commit?.issuedByName).toBe('Administrador');
    expect(documentText(anchoredBody.chapter)).toContain('Parágrafo inserido depois da âncora.');

    const sectionEnd = await call('POST', `/api/agent/chapters/${chapterId}/paragraphs`, {
      content: 'Parágrafo no fim da seção B.',
      format: 'markdown',
      section: { heading: 'Seção B' },
    });
    expect(sectionEnd.statusCode).toBe(200);
    const sectionBody = sectionEnd.json<EditResponse>();
    expect(sectionBody.commit?.authorName).toBe(AGENT_DISPLAY_NAME);
    expect(documentText(sectionBody.chapter)).toContain('Parágrafo no fim da seção B.');
  });

  it('substitui um parágrafo encontrado pela âncora', async () => {
    const response = await call('PATCH', `/api/agent/chapters/${chapterId}/paragraphs`, {
      find: 'Texto inicial da seção A.',
      content: 'Texto substituído da seção A.',
      format: 'markdown',
    });
    expect(response.statusCode).toBe(200);
    const body = response.json<EditResponse>();
    expect(body.commit?.authorName).toBe(AGENT_DISPLAY_NAME);
    expect(body.commit?.issuedByName).toBe('Administrador');
    expect(documentText(body.chapter)).toContain('Texto substituído da seção A.');
    expect(documentText(body.chapter)).not.toContain('Texto inicial da seção A.');
  });

  it('substitui o corpo de uma seção mantendo o título', async () => {
    const response = await call('POST', `/api/agent/chapters/${chapterId}/sections/body`, {
      section: { heading: 'Seção B' },
      content: 'Corpo novo da seção B.',
      format: 'markdown',
    });
    expect(response.statusCode).toBe(200);
    const body = response.json<EditResponse>();
    expect(body.commit?.authorName).toBe(AGENT_DISPLAY_NAME);
    const text = documentText(body.chapter);
    expect(text).toContain('Seção B');
    expect(text).toContain('Corpo novo da seção B.');
    expect(text).not.toContain('Texto inicial da seção B.');
  });

  it('anexa blocos ao fim do capítulo', async () => {
    const response = await call('POST', `/api/agent/chapters/${chapterId}/append`, {
      content: 'Anexado ao fim do capítulo.',
      format: 'markdown',
    });
    expect(response.statusCode).toBe(200);
    const body = response.json<EditResponse>();
    expect(body.commit?.authorName).toBe(AGENT_DISPLAY_NAME);
    expect(documentText(body.chapter)).toContain('Anexado ao fim do capítulo.');
  });

  it('responde 404 quando a âncora ou a seção não existem', async () => {
    const missingAnchor = await call('PATCH', `/api/agent/chapters/${chapterId}/paragraphs`, {
      find: 'trecho que não existe',
      content: 'x',
      format: 'markdown',
    });
    expect(missingAnchor.statusCode).toBe(404);

    const missingSection = await call('POST', `/api/agent/chapters/${chapterId}/paragraphs`, {
      content: 'x',
      format: 'markdown',
      section: { heading: 'Seção inexistente' },
    });
    expect(missingSection.statusCode).toBe(404);

    const missingBody = await call(
      'POST',
      `/api/agent/chapters/${chapterId}/sections/body`,
      { section: { heading: 'Seção inexistente' }, content: 'x', format: 'markdown' },
    );
    expect(missingBody.statusCode).toBe(404);
  });

  it('responde 409 quando o hash de origem mudou', async () => {
    const before = await call('GET', `/api/agent/chapters/${chapterId}`);
    const base = contentHash(before.json<ChapterResponse>().chapter.content);

    const changed = await call('POST', `/api/agent/chapters/${chapterId}/append`, {
      content: 'Alteração intermediária.',
      format: 'markdown',
    });
    expect(changed.statusCode).toBe(200);

    const conflict = await call('POST', `/api/agent/chapters/${chapterId}/append`, {
      content: 'Tentativa sobre versão antiga.',
      format: 'markdown',
      baseContentHash: base,
    });
    expect(conflict.statusCode).toBe(409);
    const body = conflict.json<ConflictResponse>();
    expect(body.error).toBe('conflict');
    expect(body.chapter.id).toBe(chapterId);
  });

  it('envia imagem e insere a figura no capítulo', async () => {
    const multipart = buildMultipart({
      filename: 'figura.png',
      contentType: 'image/png',
      data: PNG_1X1,
    });
    const uploaded = await context.app.inject({
      method: 'POST',
      url: '/api/agent/images',
      headers: { authorization: `Bearer ${token}`, ...multipart.headers },
      payload: multipart.payload,
    });
    expect(uploaded.statusCode).toBe(201);
    const uploadBody = uploaded.json<ImageResponse>();
    expect(uploadBody.commit?.authorName).toBe(AGENT_DISPLAY_NAME);

    const figure = await call('POST', `/api/agent/chapters/${chapterId}/figure`, {
      imageId: uploadBody.image.id,
      caption: 'Legenda da figura',
      label: 'fig-teste',
    });
    expect(figure.statusCode).toBe(200);
    const figureBody = figure.json<EditResponse>();
    expect(figureBody.commit?.authorName).toBe(AGENT_DISPLAY_NAME);

    const node = findNode(figureBody.chapter.content, 'figure');
    expect(node?.attrs).toMatchObject({
      imageId: uploadBody.image.id,
      caption: 'Legenda da figura',
      label: 'fig-teste',
      width: 100,
      source: '',
    });
  });

  it('inclui referência e sigla com ponto no histórico', async () => {
    const reference = await call('POST', '/api/agent/bibliography', {
      dados: {
        type: 'article',
        fields: { title: 'Um artigo', author: 'Silva, Ana', year: '2024' },
      },
    });
    expect(reference.statusCode).toBe(201);
    const referenceBody = reference.json<{
      entry: { chave: string; tipo: string; campos: Record<string, string> };
      criada: boolean;
      commit: ProjectCommit | null;
    }>();
    expect(referenceBody.criada).toBe(true);
    expect(referenceBody.entry.campos.title).toBe('Um artigo');
    expect(referenceBody.commit?.bibChanged).toBe(true);

    const acronym = await call('POST', '/api/agent/acronyms', {
      sigla: 'API',
      significado: 'Application Programming Interface',
    });
    expect(acronym.statusCode).toBe(201);
    const acronymBody = acronym.json<{ acronym: Acronym; commit: ProjectCommit | null }>();
    expect(acronymBody.acronym.key).toBe('API');
    expect(acronymBody.commit).not.toBeNull();
  });

  it('lê a última compilação', async () => {
    const response = await call('GET', '/api/agent/compile');
    expect(response.statusCode).toBe(200);
    expect(response.json<{ compile: unknown }>().compile).toBeNull();
  });

  it('exige Bearer e recusa token revogado ou expirado', async () => {
    const anonymous = await context.app.inject({ method: 'GET', url: '/api/agent' });
    expect(anonymous.statusCode).toBe(401);

    const revoked = createAgentToken(context.db, {
      projectId: project.id,
      issuerUserId: issuer.id,
      agentName: 'Revogado',
      model: 'Modelo',
    });
    context.db
      .prepare('UPDATE agent_tokens SET revoked_at = ? WHERE id = ?')
      .run(new Date().toISOString(), revoked.agentToken.id);
    const revokedResponse = await context.app.inject({
      method: 'GET',
      url: '/api/agent',
      headers: { authorization: `Bearer ${revoked.token}` },
    });
    expect(revokedResponse.statusCode).toBe(401);

    const expired = createAgentToken(context.db, {
      projectId: project.id,
      issuerUserId: issuer.id,
      agentName: 'Expirado',
      model: 'Modelo',
    });
    context.db
      .prepare('UPDATE agent_tokens SET expires_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 1000).toISOString(), expired.agentToken.id);
    const expiredResponse = await context.app.inject({
      method: 'GET',
      url: '/api/agent',
      headers: { authorization: `Bearer ${expired.token}` },
    });
    expect(expiredResponse.statusCode).toBe(401);
  });

  it('usa o projeto do token, não outro projeto', async () => {
    const otherProject = await createProject(context.app, cookie, { title: 'Outro projeto' });
    const other = createAgentToken(context.db, {
      projectId: otherProject.id,
      issuerUserId: issuer.id,
      agentName: 'Outro agente',
      model: 'Outro modelo',
    });

    const response = await context.app.inject({
      method: 'GET',
      url: '/api/agent',
      headers: { authorization: `Bearer ${other.token}` },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json<{ project: Project; chapters: ChapterSummary[] }>();
    expect(body.project.id).toBe(otherProject.id);
    expect(body.project.id).not.toBe(project.id);
    expect(body.chapters.every((chapter) => chapter.projectId === otherProject.id)).toBe(true);
  });

  it('responde 423 quando outra sessão mantém o bloqueio do capítulo', async () => {
    presence.heartbeat({
      projectId: project.id,
      userId: issuer.id,
      displayName: 'Administrador',
      sessionKey: 'sessao-humana',
      chapterId,
      blockIndex: null,
      typing: true,
      wantsLock: true,
      canWrite: true,
    });

    const response = await call('POST', `/api/agent/chapters/${chapterId}/append`, {
      content: 'Edição bloqueada.',
      format: 'markdown',
    });
    expect(response.statusCode).toBe(423);
  });

  it('mantém o usuário-agente fora de membros e da administração', async () => {
    const agent = context.db
      .prepare('SELECT id FROM agent_tokens WHERE project_id = ?')
      .get(project.id) as { id: string } | undefined;
    expect(agent?.id).toBeTruthy();

    const members = await context.app.inject({
      method: 'GET',
      url: `/api/projects/${project.id}/members`,
      headers: { cookie },
    });
    expect(members.statusCode).toBe(200);
    const memberIds = members.json<{ members: ProjectMember[] }>().members.map((m) => m.userId);
    expect(memberIds).not.toContain(agent?.id);

    const users = await context.app.inject({
      method: 'GET',
      url: '/api/users',
      headers: { cookie },
    });
    expect(users.statusCode).toBe(200);
    const userIds = users.json<{ users: User[] }>().users.map((user) => user.id);
    expect(userIds).not.toContain(agent?.id);
  });

  describe('gestão de tokens do projeto', () => {
    it('cria, lista e revoga tokens (somente o dono)', async () => {
      const created = await context.app.inject({
        method: 'POST',
        url: `/api/projects/${project.id}/agent-tokens`,
        headers: { cookie },
        payload: { agentName: 'Agente da rota', model: 'Modelo da rota' },
      });
      expect(created.statusCode).toBe(201);
      const createdBody = created.json<{
        token: string;
        agentToken: { id: string; projectId: string; agentName: string };
      }>();
      expect(createdBody.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
      expect(createdBody.agentToken.projectId).toBe(project.id);
      expect(createdBody.agentToken.agentName).toBe('Agente da rota');

      const listed = await context.app.inject({
        method: 'GET',
        url: `/api/projects/${project.id}/agent-tokens`,
        headers: { cookie },
      });
      expect(listed.statusCode).toBe(200);
      const agentTokens = listed.json<{
        agentTokens: Array<{ id: string; agentName: string; issuerName: string }>;
      }>().agentTokens;
      expect(agentTokens.map((item) => item.id)).toContain(createdBody.agentToken.id);
      expect(agentTokens[0]?.issuerName).toBe('Administrador');

      const removed = await context.app.inject({
        method: 'DELETE',
        url: `/api/projects/${project.id}/agent-tokens/${createdBody.agentToken.id}`,
        headers: { cookie },
      });
      expect(removed.statusCode).toBe(204);

      const afterRevoke = await context.app.inject({
        method: 'GET',
        url: '/api/agent',
        headers: { authorization: `Bearer ${createdBody.token}` },
      });
      expect(afterRevoke.statusCode).toBe(401);

      const missing = await context.app.inject({
        method: 'DELETE',
        url: `/api/projects/${project.id}/agent-tokens/nao-existe`,
        headers: { cookie },
      });
      expect(missing.statusCode).toBe(404);
    });

    it('recusa a gestão para quem não é dono e sem sessão', async () => {
      const anonymous = await context.app.inject({
        method: 'GET',
        url: `/api/projects/${project.id}/agent-tokens`,
      });
      expect(anonymous.statusCode).toBe(401);

      const invalid = await context.app.inject({
        method: 'POST',
        url: `/api/projects/${project.id}/agent-tokens`,
        headers: { cookie },
        payload: { agentName: '', model: '' },
      });
      expect(invalid.statusCode).toBe(400);
    });
  });
});
