import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { Project } from '@editmytex/shared';

import { migrate, openDatabase } from '../src/db/index.js';
import { MIGRATIONS } from '../src/db/migrations.js';
import { findUserByUsername } from '../src/db/users.js';
import { createCommit, findCommit, listCommits } from '../src/history/commits.js';
import {
  createProject,
  createTestContext,
  login,
  type TestContext,
} from './helpers.js';

describe('atribuição de commits aos emissores de token', () => {
  let context: TestContext;
  let project: Project;
  let issuerId: string;
  let issuerName: string;

  beforeEach(async () => {
    context = await createTestContext();
    const { cookie } = await login(context.app);
    project = await createProject(context.app, cookie);

    const issuer = findUserByUsername(context.db, 'admin');
    if (!issuer) throw new Error('Usuário de teste não encontrado.');
    issuerId = issuer.id;
    issuerName = issuer.displayName;
  });

  afterEach(async () => {
    await context.close();
  });

  it('grava o emissor e expõe issuedByName no ponto', () => {
    const withIssuer = createCommit(context.db, {
      projectId: project.id,
      userId: issuerId,
      trigger: 'manual',
      label: 'Alteração do agente',
      force: true,
      issuedByUserId: issuerId,
    });
    expect(withIssuer).not.toBeNull();
    if (!withIssuer) throw new Error('O ponto com emissor não foi criado.');
    expect(withIssuer.authorId).toBe(issuerId);
    expect(withIssuer.issuedByName).toBe(issuerName);

    const withoutIssuer = createCommit(context.db, {
      projectId: project.id,
      userId: issuerId,
      trigger: 'manual',
      label: 'Alteração humana',
      force: true,
    });
    expect(withoutIssuer).not.toBeNull();
    if (!withoutIssuer) throw new Error('O ponto sem emissor não foi criado.');
    expect(withoutIssuer.issuedByName).toBeNull();

    const stored = context.db
      .prepare('SELECT issued_by_user_id FROM commits WHERE id = ?')
      .get(withIssuer.id) as { issued_by_user_id: string | null } | undefined;
    expect(stored?.issued_by_user_id).toBe(issuerId);

    const found = findCommit(context.db, project.id, withIssuer.id);
    expect(found?.issuedByName).toBe(issuerName);

    const listed = listCommits(context.db, project.id);
    const byId = new Map(listed.map((commit) => [commit.id, commit]));
    expect(byId.get(withIssuer.id)?.issuedByName).toBe(issuerName);
    expect(byId.get(withoutIssuer.id)?.issuedByName).toBeNull();
  });

  it('preserva pontos gravados antes da migração v10', () => {
    const legacy: DatabaseSync = openDatabase(':memory:');
    try {
      legacy.exec(`
        CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
      `);
      // Aplica apenas as migrações 1–9: o banco fica no estado anterior aos agentes.
      for (const migration of MIGRATIONS.filter((entry) => entry.version <= 9)) {
        legacy.exec('BEGIN IMMEDIATE;');
        legacy.exec(migration.sql);
        legacy
          .prepare('INSERT INTO schema_version (version, applied_at) VALUES (?, ?)')
          .run(migration.version, '2024-01-01T00:00:00.000Z');
        legacy.exec('COMMIT;');
      }

      legacy
        .prepare(
          `INSERT INTO users
             (id, username, display_name, role, password_hash, password_salt, created_at)
           VALUES ('u-legacy', 'antiga', 'Usuária Antiga', 'user', 'hash', 'salt',
                   '2024-01-01T00:00:00.000Z')`,
        )
        .run();
      legacy
        .prepare(
          `INSERT INTO projects (id, user_id, title, template, settings, created_at, updated_at)
           VALUES ('p-legacy', 'u-legacy', 'Projeto antigo', 'tcc',
                   '{"template":"tcc","citationStyle":"apa"}',
                   '2024-01-01T00:00:00.000Z', '2024-01-01T00:00:00.000Z')`,
        )
        .run();
      legacy
        .prepare(
          `INSERT INTO commits
             (id, project_id, author_id, trigger, label, created_at, tree_hash, parent_id,
              total_words, changes_json, settings_changed, bib_changed)
           VALUES ('c-legacy', 'p-legacy', 'u-legacy', 'manual', NULL,
                   '2024-01-02T00:00:00.000Z', 'hash-da-arvore', NULL, 42, '[]', 0, 0)`,
        )
        .run();

      expect(() => migrate(legacy)).not.toThrow();

      const columns = legacy
        .prepare('PRAGMA table_info(commits)')
        .all() as unknown as { name: string }[];
      expect(columns.map((column) => column.name)).toContain('issued_by_user_id');

      const userColumns = legacy
        .prepare('PRAGMA table_info(users)')
        .all() as unknown as { name: string }[];
      expect(userColumns.map((column) => column.name)).toContain('is_agent');

      const user = legacy
        .prepare('SELECT is_agent FROM users WHERE id = ?')
        .get('u-legacy') as { is_agent: number };
      expect(user.is_agent).toBe(0);

      const commit = findCommit(legacy, 'p-legacy', 'c-legacy');
      expect(commit).toMatchObject({
        id: 'c-legacy',
        authorName: 'Usuária Antiga',
        issuedByName: null,
        totalWords: 42,
        trigger: 'manual',
      });
      expect(listCommits(legacy, 'p-legacy')).toHaveLength(1);

      // Um ponto novo depois da migração continua podendo indicar o emissor.
      const withIssuer = createCommit(legacy, {
        projectId: 'p-legacy',
        userId: 'u-legacy',
        trigger: 'manual',
        label: 'Depois da migração',
        force: true,
        issuedByUserId: 'u-legacy',
      });
      expect(withIssuer).not.toBeNull();
      expect(withIssuer?.issuedByName).toBe('Usuária Antiga');
      expect(listCommits(legacy, 'p-legacy')).toHaveLength(2);
    } finally {
      legacy.close();
    }
  });
});
