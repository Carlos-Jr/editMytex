import type { DatabaseSync } from 'node:sqlite';
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';

import type { Config } from './config.js';
import { createGuards } from './auth/guard.js';
import { LoginRateLimiter } from './auth/rate-limit.js';
import { HttpError, toApiError } from './http/errors.js';
import { registerRequestLocale } from './i18n.js';
import { MAX_IMAGE_BYTES, registerImagesRoutes } from './routes/images.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerUsersRoutes } from './routes/users.js';
import { registerProjectsRoutes } from './routes/projects.js';
import { registerChaptersRoutes } from './routes/chapters.js';
import { registerBibRoutes } from './routes/bib.js';
import { registerCompileRoutes } from './routes/compile.js';
import { registerAcronymsRoutes } from './routes/acronyms.js';
import { registerMembersRoutes } from './routes/members.js';
import { registerCommentsRoutes } from './routes/comments.js';
import { registerStatsRoutes } from './routes/stats.js';
import { registerDoiRoutes } from './routes/doi.js';
import { registerExportRoutes } from './routes/export.js';
import { registerAttachmentRoutes } from './routes/attachments.js';
import { registerAgentRoutes } from './routes/agent.js';
import { registerAgentTokenRoutes } from './routes/agent-tokens.js';
import { registerAssistantRoutes } from './routes/assistant.js';
import { registerAssistantChatRoutes } from './routes/assistant-chat.js';
import { registerHistoryRoutes } from './routes/history.js';
import { registerPresenceRoutes } from './routes/presence.js';
import { PresenceRegistry } from './presence/index.js';
import { registerAssistantAdminRoutes } from './assistant/admin-routes.js';
import { AssistantRateLimiter } from './assistant/rate-limit.js';
import { createAssistantSettingsStore } from './assistant/settings.js';
import { currentLocale, t, translateMessage } from '@editmytex/shared';

export type NotFoundHandler = (request: FastifyRequest, reply: FastifyReply) => void;

export interface BuildAppOptions {
  config: Config;
  db: DatabaseSync;
  /** Tratamento de rotas não encontradas; padrão: JSON 404 da API. */
  notFoundHandler?: NotFoundHandler;
  /** Registro de presença; os testes injetam um com relógio simulado. */
  presence?: PresenceRegistry;
  /**
   * Liga a limpeza periódica da presença em segundo plano. Padrão: ligada
   * fora dos testes (os testes não deixam timers rodando).
   */
  presenceCleanup?: boolean;
  /**
   * Versão do frontend em produção (do `version.json` do build). Vai no
   * cabeçalho `X-App-Version` de toda resposta da API: uma aba com a versão
   * antiga percebe a diferença e se atualiza.
   */
  appVersion?: string | null;
}

/** Monta a instância do Fastify (usada pelo servidor e pelos testes). */
export async function buildApp({
  config,
  db,
  notFoundHandler,
  presence: providedPresence,
  presenceCleanup,
  appVersion,
}: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: config.nodeEnv === 'test' ? false : { level: 'info' },
    bodyLimit: 10 * 1024 * 1024,
    trustProxy: true,
  });

  if (appVersion) {
    app.addHook('onSend', async (_request, reply, payload) => {
      reply.header('X-App-Version', appVersion);
      return payload;
    });
  }

  await app.register(cookie);
  registerRequestLocale(app);
  await app.register(multipart, {
    limits: {
      fileSize: MAX_IMAGE_BYTES,
      files: 1,
      fields: 10,
    },
  });

  app.decorateRequest('user', null);
  app.decorateRequest('sessionToken', null);

  const guards = createGuards(db, config);
  const limiter = new LoginRateLimiter(5, 60_000);
  // Presença em memória: sem persistência, some quando o processo encerra.
  const presence = providedPresence ?? new PresenceRegistry();
  if (presenceCleanup ?? config.nodeEnv !== 'test') presence.start();
  app.addHook('onClose', async () => {
    presence.stop();
  });
  // Configuração efetiva do Assistente (banco > ambiente > padrões), com cache
  // em memória invalidado a cada PUT do administrador.
  const assistantSettings = createAssistantSettingsStore({ db, config });
  // O Assistente de escrita e o chat com ferramentas dividem o mesmo limite.
  const assistantLimiter = new AssistantRateLimiter(
    assistantSettings.getEffective().ratePerHour,
  );

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      // Mensagens montadas fora do pedido (validações definidas no carregamento
      // do módulo) chegam em português: traduz no idioma do pedido.
      const body = toApiError(error);
      return reply
        .status(error.statusCode)
        .send({ ...body, message: translateMessage(currentLocale(), body.message) });
    }

    const cause = error as { code?: string; statusCode?: number };
    if (cause.code === 'FST_REQ_FILE_TOO_LARGE') {
      return reply.status(413).send({
        error: 'file_too_large',
        message: t('O arquivo excede o limite de 15 MB.'),
      } satisfies { error: string; message: string });
    }

    const statusCode = typeof cause.statusCode === 'number' ? cause.statusCode : 500;
    if (statusCode >= 400 && statusCode < 500) {
      return reply.status(statusCode).send({
        error: 'bad_request',
        message: t('Requisição inválida.'),
      });
    }

    request.log.error(error);
    return reply.status(500).send({
      error: 'internal',
      message: t('Erro interno do servidor.'),
    });
  });

  app.setNotFoundHandler((request, reply) => {
    if (notFoundHandler) {
      notFoundHandler(request, reply);
      return;
    }
    reply.status(404).send({
      error: 'not_found',
      message: t('Recurso não encontrado.'),
    });
  });

  app.get('/api/health', async () => ({ ok: true }));

  registerAuthRoutes(app, { db, config, limiter, guards });
  registerUsersRoutes(app, { db, config, guards });
  registerProjectsRoutes(app, { db, config, guards });
  registerChaptersRoutes(app, { db, config, guards, presence });
  registerHistoryRoutes(app, { db, config, guards });
  registerPresenceRoutes(app, { db, guards, presence });
  registerBibRoutes(app, { db, guards });
  registerImagesRoutes(app, { db, config, guards });
  registerCompileRoutes(app, { db, config, guards });
  registerAcronymsRoutes(app, { db, guards });
  registerMembersRoutes(app, { db, guards });
  registerCommentsRoutes(app, { db, guards });
  registerStatsRoutes(app, { db, guards });
  const projectScopedDeps = { db, config, guards };
  registerAssistantRoutes(app, {
    db,
    config,
    guards,
    settings: assistantSettings,
    limiter: assistantLimiter,
  });
  registerAssistantChatRoutes(app, {
    db,
    guards,
    settings: assistantSettings,
    limiter: assistantLimiter,
  });
  registerAssistantAdminRoutes(app, {
    guards,
    store: assistantSettings,
  });
  registerDoiRoutes(app, projectScopedDeps);
  registerExportRoutes(app, projectScopedDeps);
  registerAttachmentRoutes(app, projectScopedDeps);
  registerAgentTokenRoutes(app, { db, config, guards });
  registerAgentRoutes(app, { db, config, guards, presence });

  return app;
}
