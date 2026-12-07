import type { DatabaseSync } from 'node:sqlite';

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

/**
 * Migrações versionadas. Cada entrada é aplicada uma única vez e registrada
 * em `schema_version`; nunca altere uma migração já publicada.
 */
export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'estrutura_inicial',
    sql: `
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE INDEX idx_sessions_user_id ON sessions(user_id);

      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        template TEXT NOT NULL,
        settings TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_projects_user_id ON projects(user_id);

      CREATE TABLE chapters (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        position INTEGER NOT NULL,
        included INTEGER NOT NULL DEFAULT 1 CHECK (included IN (0, 1)),
        content TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_chapters_project_position ON chapters(project_id, position);

      CREATE TABLE images (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        filename TEXT NOT NULL,
        stored_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        default_label TEXT NOT NULL,
        default_caption TEXT NOT NULL,
        size INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_images_project_id ON images(project_id);

      CREATE TABLE bib_entries (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        type TEXT NOT NULL,
        fields TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (project_id, key)
      );
      CREATE INDEX idx_bib_entries_project_id ON bib_entries(project_id);

      CREATE TABLE compile_jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'success', 'error')),
        message TEXT,
        created_at TEXT NOT NULL,
        finished_at TEXT,
        pdf_path TEXT,
        log_path TEXT
      );
      CREATE INDEX idx_compile_jobs_project_status ON compile_jobs(project_id, status);
    `,
  },
  {
    version: 2,
    name: 'tipos_de_secao_e_versoes',
    sql: `
      ALTER TABLE chapters ADD COLUMN kind TEXT NOT NULL DEFAULT 'chapter';
      ALTER TABLE chapters ADD COLUMN word_goal INTEGER;
      ALTER TABLE chapters ADD COLUMN notes TEXT NOT NULL DEFAULT '';
      UPDATE chapters
         SET kind = 'chapter'
       WHERE kind NOT IN ('chapter', 'appendix', 'annex');

      CREATE TABLE chapter_versions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
        source TEXT NOT NULL CHECK (source IN ('auto', 'manual')),
        label TEXT,
        title TEXT NOT NULL,
        word_count INTEGER NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_chapter_versions_chapter ON chapter_versions(chapter_id, created_at);
      CREATE INDEX idx_chapter_versions_project ON chapter_versions(project_id);
    `,
  },
  {
    version: 3,
    name: 'siglas_compartilhamento_e_comentarios',
    sql: `
      CREATE TABLE acronyms (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        long TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (project_id, key)
      );
      CREATE INDEX idx_acronyms_project_id ON acronyms(project_id);

      CREATE TABLE project_members (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('editor', 'reviewer')),
        created_at TEXT NOT NULL,
        PRIMARY KEY (project_id, user_id)
      );
      CREATE INDEX idx_project_members_user_id ON project_members(user_id);

      CREATE TABLE comments (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
        author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        anchor_quote TEXT NOT NULL,
        anchor_prefix TEXT NOT NULL,
        anchor_suffix TEXT NOT NULL,
        body TEXT NOT NULL,
        resolved INTEGER NOT NULL DEFAULT 0 CHECK (resolved IN (0, 1)),
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_comments_project_chapter ON comments(project_id, chapter_id);
      CREATE INDEX idx_comments_author_id ON comments(author_id);

      CREATE TABLE comment_replies (
        id TEXT PRIMARY KEY,
        comment_id TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
        author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_comment_replies_comment ON comment_replies(comment_id, created_at);
    `,
  },
  {
    version: 4,
    name: 'anexos_da_bibliografia',
    sql: `
      ALTER TABLE bib_entries ADD COLUMN attachment_filename TEXT;
      ALTER TABLE bib_entries ADD COLUMN attachment_size INTEGER;
      ALTER TABLE bib_entries ADD COLUMN attachment_uploaded_at TEXT;
    `,
  },
  {
    version: 5,
    name: 'estatisticas_de_escrita',
    sql: `
      CREATE TABLE writing_days (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        date TEXT NOT NULL,
        words INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (project_id, user_id, date)
      );
      CREATE INDEX idx_writing_days_project_user ON writing_days(project_id, user_id, date);

      CREATE TABLE writing_goals (
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        daily_goal INTEGER,
        PRIMARY KEY (project_id, user_id)
      );
    `,
  },
  {
    version: 6,
    name: 'historico_do_projeto',
    sql: `
      -- O histórico por capítulo foi substituído pelo histórico do projeto.
      DROP TABLE IF EXISTS chapter_versions;

      -- Exclusão lógica: o arquivo só é removido pela poda, quando nenhum
      -- ponto retido do histórico o referencia.
      ALTER TABLE images ADD COLUMN deleted_at TEXT;

      -- Armazenamento endereçado por conteúdo: JSON canônico + SHA-256.
      CREATE TABLE blobs (
        hash TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        size INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE commits (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        trigger TEXT NOT NULL CHECK (trigger IN ('idle', 'switch', 'leave', 'compile', 'manual', 'restore', 'auto')),
        label TEXT,
        created_at TEXT NOT NULL,
        tree_hash TEXT NOT NULL,
        parent_id TEXT REFERENCES commits(id) ON DELETE SET NULL,
        total_words INTEGER NOT NULL DEFAULT 0,
        changes_json TEXT NOT NULL DEFAULT '[]',
        settings_changed INTEGER NOT NULL DEFAULT 0 CHECK (settings_changed IN (0, 1)),
        bib_changed INTEGER NOT NULL DEFAULT 0 CHECK (bib_changed IN (0, 1))
      );
      CREATE INDEX idx_commits_project_created ON commits(project_id, created_at DESC);
      CREATE INDEX idx_commits_parent ON commits(parent_id);
    `,
  },
  {
    version: 7,
    name: 'configuracoes_do_sistema',
    sql: `
      -- Preferências administrativas (por exemplo, as do Assistente de escrita).
      -- Segredos são guardados criptografados; nunca em texto puro.
      CREATE TABLE app_settings (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 8,
    name: 'modo_de_compilacao',
    sql: `
      -- 'full' = PDF completo (capa, pré-textuais, ABNT);
      -- 'draft' = "PDF rápido (rascunho)", gerado direto do Markdown.
      -- Jobs anteriores à coluna são completos.
      ALTER TABLE compile_jobs ADD COLUMN mode TEXT NOT NULL DEFAULT 'full';
      UPDATE compile_jobs SET mode = 'full' WHERE mode NOT IN ('full', 'draft');
    `,
  },
  {
    version: 9,
    name: 'detalhes_do_erro_de_compilacao',
    sql: `
      -- JSON com o capítulo, o trecho, o caractere e o erro do LaTeX de uma
      -- compilação que falhou (CompileErrorDetails); NULL nos demais jobs.
      ALTER TABLE compile_jobs ADD COLUMN details TEXT;
    `,
  },
  {
    version: 10,
    name: 'agentes_externos',
    sql: `
      -- Usuário-agente: existe em users para assinar o histórico, mas não
      -- aparece no painel de administração nem na lista de membros.
      ALTER TABLE users ADD COLUMN is_agent INTEGER NOT NULL DEFAULT 0;

      -- Usuário humano que emitiu o token do agente; NULL nos pontos comuns.
      ALTER TABLE commits ADD COLUMN issued_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;

      -- Token temporário com escopo de um único projeto. Só o hash SHA-256
      -- fica guardado; o token em claro é devolvido uma única vez na criação.
      CREATE TABLE agent_tokens (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        agent_name TEXT NOT NULL,
        model TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked_at TEXT
      );
      CREATE INDEX idx_agent_tokens_project ON agent_tokens(project_id);
      CREATE INDEX idx_agent_tokens_user ON agent_tokens(user_id);
    `,
  },
];

/** Versão mais recente conhecida pelo código. */
export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0;

function currentVersion(db: DatabaseSync): number {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  const row = db.prepare('SELECT MAX(version) AS version FROM schema_version').get() as
    | { version: number | null }
    | undefined;
  return row?.version ?? 0;
}

/** Aplica as migrações pendentes, uma transação por versão. */
export function migrate(db: DatabaseSync): void {
  db.exec('PRAGMA foreign_keys = ON;');
  const applied = currentVersion(db);

  for (const migration of MIGRATIONS) {
    if (migration.version <= applied) continue;

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_version (version, applied_at) VALUES (?, ?)').run(
        migration.version,
        new Date().toISOString(),
      );
      db.exec('COMMIT;');
    } catch (error) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // Ignora erro de rollback; o erro da migração é o relevante.
      }
      throw new Error(`Falha ao aplicar a migração ${migration.version} (${migration.name}).`, {
        cause: error,
      });
    }
  }
}
