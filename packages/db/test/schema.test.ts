import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import * as schema from '../src/schema/index.js';

const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));
const authHooksPath = fileURLToPath(new URL('../supabase/auth-hooks.sql', import.meta.url));

function readGeneratedSql(): string {
  const files = readdirSync(migrationsDir).filter((file) => file.endsWith('.sql'));
  expect(files.length).toBeGreaterThan(0);
  return files.map((file) => readFileSync(`${migrationsDir}/${file}`, 'utf8')).join('\n');
}

/**
 * Every exported table, ignoring enums, relations, and constants. The values
 * are widened to `unknown` first because the export union is too specific for
 * a type predicate to narrow directly.
 */
const tables: PgTable[] = (Object.values(schema) as unknown[]).filter((value): value is PgTable =>
  is(value, PgTable),
);

describe('schema definition', () => {
  it('declares every table from docs/02', () => {
    const names = tables.map((table) => getTableConfig(table).name).sort();
    for (const required of [
      'users',
      'organizations',
      'organization_members',
      'students',
      'resumes',
      'jobs',
      'companies',
      'job_sources',
      'early_access_signups',
      'applications',
      'contacts',
      'messages',
      'tasks',
      'analytics_events',
    ]) {
      expect(names).toContain(required);
    }
  });

  it('gives every table a primary key or a composite primary key', () => {
    for (const table of tables) {
      const config = getTableConfig(table);
      const hasColumnPk = config.columns.some((column) => column.primary);
      const hasCompositePk = config.primaryKeys.length > 0;
      expect(
        hasColumnPk || hasCompositePk,
        `table ${config.name} has no primary key`,
      ).toBe(true);
    }
  });

  it('never stores a raw credential column', () => {
    // docs/09: tokens live in the secret store; only references belong in Postgres.
    const forbidden = ['access_token', 'refresh_token', 'oauth_token', 'client_secret'];
    for (const table of tables) {
      const config = getTableConfig(table);
      for (const column of config.columns) {
        expect(
          forbidden,
          `${config.name}.${column.name} looks like a raw credential`,
        ).not.toContain(column.name);
      }
    }
  });
});

describe('generated migration', () => {
  const sqlText = readGeneratedSql();

  it('enforces the dedupe constraints called for in docs/02', () => {
    expect(sqlText).toContain('CREATE UNIQUE INDEX "jobs_job_hash_key"');
    expect(sqlText).toContain('CREATE UNIQUE INDEX "jobs_source_external_id_key"');
    expect(sqlText).toContain('CREATE UNIQUE INDEX "connector_accounts_provider_external_key"');
    expect(sqlText).toContain('CREATE UNIQUE INDEX "companies_normalized_name_key"');
  });

  it('keeps one row per job board and restricts board tokens to a URL-safe charset', () => {
    // job_sources: the board token is spliced into an outbound URL, so the database refuses
    // anything that could steer it (dots, slashes, query or userinfo characters) even for
    // rows written by hand.
    expect(sqlText).toContain('CONSTRAINT "job_sources_provider_board_token_key" UNIQUE("provider","board_token")');
    expect(sqlText).toContain(
      `CONSTRAINT "job_sources_board_token_check" CHECK ("job_sources"."board_token" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$')`,
    );
    expect(sqlText).toContain(`CREATE TYPE "public"."job_board_provider" AS ENUM('greenhouse', 'lever', 'ashby')`);
  });

  it('keeps the early-access list to one row per address, with its invariants in the database', () => {
    // early_access_signups holds email addresses collected from the public internet: the table
    // itself refuses upper-case or padded addresses, unknown interests and statuses, malformed or
    // self-pointing referral codes, so a row written by hand cannot break the ranking query.
    expect(sqlText).toContain('CONSTRAINT "early_access_signups_email_key" UNIQUE("email")');
    expect(sqlText).toContain('CONSTRAINT "early_access_signups_referral_code_key" UNIQUE("referral_code")');
    expect(sqlText).toContain('CONSTRAINT "early_access_signups_interest_check"');
    expect(sqlText).toContain('CONSTRAINT "early_access_signups_status_check"');
    expect(sqlText).toContain('CONSTRAINT "early_access_signups_no_self_referral_check"');
    expect(sqlText).toContain('FOREIGN KEY ("referred_by_code") REFERENCES "public"."early_access_signups"("referral_code") ON DELETE set null');
    // Additive only: this migration must never drop or rewrite anything that already exists.
    const statements = sqlText
      .slice(sqlText.indexOf('CREATE TABLE "early_access_signups"'))
      .split('--> statement-breakpoint')
      .map((statement) => statement.trim())
      .filter((statement) => statement !== '');
    expect(statements.length).toBeGreaterThanOrEqual(3);
    for (const statement of statements) {
      expect(statement, 'early-access migration must only create things').toMatch(
        /^(CREATE TABLE|CREATE INDEX|ALTER TABLE "early_access_signups" ADD CONSTRAINT)\b/,
      );
    }
  });

  it('makes email uniqueness case-insensitive', () => {
    expect(sqlText).toContain('CREATE UNIQUE INDEX "users_email_key" ON "users" USING btree (lower("email"))');
  });

  it('enforces idempotency on the two endpoints that require it', () => {
    // docs/04: application submission and outreach sending.
    expect(sqlText).toContain('CREATE UNIQUE INDEX "applications_user_idempotency_key"');
    expect(sqlText).toContain('CREATE UNIQUE INDEX "messages_user_idempotency_key"');
  });

  it('creates vector columns for resume, job, and contact embeddings', () => {
    expect(sqlText).toMatch(/"embedding" vector\(1536\)/);
    const vectorColumns = sqlText.match(/"embedding" vector\(1536\)/g) ?? [];
    expect(vectorColumns.length).toBeGreaterThanOrEqual(3);
  });

  it('cascades deletes from users so data-deletion requests are satisfiable', () => {
    // docs/09 § Compliance posture: support data export and deletion workflows.
    expect(sqlText).toMatch(/"resumes_user_id_users_user_id_fk"[\s\S]{0,200}ON DELETE cascade/);
  });

  it('never re-adds the sessions table Supabase Auth now owns', () => {
    // Refresh-token rotation moved to Supabase Auth (packages/db/supabase/auth-hooks.sql)
    // when the sessions table was dropped — it should never come back.
    expect(tables.map((table) => getTableConfig(table).name)).not.toContain('sessions');
  });
});

describe('Supabase auth provisioning', () => {
  const authHooksSql = readFileSync(authHooksPath, 'utf8');

  it('cascades from auth.users so a Supabase account deletion removes the app profile too', () => {
    expect(authHooksSql).toMatch(
      /references auth\.users \(id\) on delete cascade/,
    );
  });

  it('grants the access-token hook only to supabase_auth_admin', () => {
    expect(authHooksSql).toContain('grant execute on function public.custom_access_token_hook to supabase_auth_admin');
    expect(authHooksSql).toContain('revoke execute on function public.custom_access_token_hook from authenticated, anon, public');
  });
});
