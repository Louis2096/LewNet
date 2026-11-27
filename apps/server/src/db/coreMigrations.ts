import type { Knex } from 'knex';
import type { Migration } from './index';

/** created_at / updated_at as ISO-8601 strings (portable across all databases). */
export function timestamps(t: Knex.CreateTableBuilder): void {
  t.string('created_at', 32).notNullable();
  t.string('updated_at', 32).notNullable();
}

export const coreMigrations: Migration[] = [
  {
    name: '20261127_0001_core_init',
    async up(knex) {
      await knex.schema.createTable('users', (t) => {
        t.increments('id').primary();
        t.string('email', 255).notNullable().unique();
        t.string('name', 200).notNullable();
        t.string('password_hash', 255).nullable();
        t.string('status', 20).notNullable().defaultTo('active');
        t.string('locale', 10).notNullable().defaultTo('de');
        t.string('theme', 10).notNullable().defaultTo('system');
        t.string('totp_secret', 64).nullable();
        t.boolean('totp_enabled').notNullable().defaultTo(false);
        t.text('recovery_codes').nullable();
        t.integer('failed_logins').notNullable().defaultTo(0);
        t.string('locked_until', 32).nullable();
        t.string('last_login_at', 32).nullable();
        t.boolean('must_change_password').notNullable().defaultTo(false);
        t.text('preferences').nullable();
        timestamps(t);
      });

      await knex.schema.createTable('roles', (t) => {
        t.increments('id').primary();
        t.string('key', 64).notNullable().unique();
        t.string('name', 100).notNullable();
        t.string('description', 500).nullable();
        t.text('permissions').notNullable();
        t.boolean('is_system').notNullable().defaultTo(false);
        timestamps(t);
      });

      await knex.schema.createTable('user_roles', (t) => {
        t.integer('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
        t.integer('role_id').unsigned().notNullable().references('id').inTable('roles').onDelete('CASCADE');
        t.primary(['user_id', 'role_id']);
      });

      await knex.schema.createTable('sessions', (t) => {
        t.string('id', 64).primary();
        t.integer('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
        t.string('created_at', 32).notNullable();
        t.string('expires_at', 32).notNullable();
        t.string('last_seen_at', 32).notNullable();
        t.integer('ttl_hours').notNullable().defaultTo(24);
        t.string('ip', 64).nullable();
        t.string('user_agent', 500).nullable();
        t.boolean('mfa_pending').notNullable().defaultTo(false);
        t.index(['user_id']);
        t.index(['expires_at']);
      });

      await knex.schema.createTable('api_tokens', (t) => {
        t.increments('id').primary();
        t.integer('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
        t.string('name', 100).notNullable();
        t.string('token_hash', 64).notNullable().unique();
        t.string('prefix', 16).notNullable();
        t.text('permissions').nullable();
        t.string('last_used_at', 32).nullable();
        t.string('expires_at', 32).nullable();
        t.string('created_at', 32).notNullable();
      });

      await knex.schema.createTable('one_time_tokens', (t) => {
        t.string('token_hash', 64).primary();
        t.string('type', 30).notNullable();
        t.integer('user_id').unsigned().nullable().references('id').inTable('users').onDelete('CASCADE');
        t.text('payload').nullable();
        t.string('expires_at', 32).notNullable();
        t.string('used_at', 32).nullable();
        t.string('created_at', 32).notNullable();
      });

      await knex.schema.createTable('settings', (t) => {
        t.string('key', 120).primary();
        t.text('value').notNullable();
        t.string('updated_at', 32).notNullable();
      });

      await knex.schema.createTable('audit_log', (t) => {
        t.increments('id').primary();
        t.integer('user_id').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
        t.string('user_name', 200).nullable();
        t.string('action', 80).notNullable();
        t.string('entity_type', 50).nullable();
        t.string('entity_id', 64).nullable();
        t.string('summary', 500).nullable();
        t.text('changes').nullable();
        t.string('ip', 64).nullable();
        t.string('created_at', 32).notNullable();
        t.index(['entity_type', 'entity_id']);
        t.index(['created_at']);
        t.index(['user_id']);
      });

      await knex.schema.createTable('notifications', (t) => {
        t.increments('id').primary();
        t.integer('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
        t.string('type', 50).notNullable();
        t.string('title', 255).notNullable();
        t.text('body').nullable();
        t.string('link', 500).nullable();
        t.string('dedupe_key', 200).nullable();
        t.string('read_at', 32).nullable();
        t.string('created_at', 32).notNullable();
        t.index(['user_id', 'read_at']);
        t.index(['dedupe_key']);
      });

      await knex.schema.createTable('attachments', (t) => {
        t.increments('id').primary();
        t.string('entity_type', 50).notNullable();
        t.string('entity_id', 64).notNullable();
        t.string('filename', 255).notNullable();
        t.string('mime_type', 150).notNullable();
        t.bigInteger('size').notNullable();
        t.string('storage_key', 255).notNullable();
        t.integer('uploaded_by').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
        t.string('created_at', 32).notNullable();
        t.index(['entity_type', 'entity_id']);
      });

      await knex.schema.createTable('custom_field_definitions', (t) => {
        t.increments('id').primary();
        t.string('entity_type', 50).notNullable();
        t.string('key', 64).notNullable();
        t.string('label', 120).notNullable();
        t.string('type', 20).notNullable();
        t.text('options').nullable();
        t.boolean('required').notNullable().defaultTo(false);
        t.boolean('show_in_list').notNullable().defaultTo(false);
        t.integer('sort_order').notNullable().defaultTo(0);
        t.string('help_text', 255).nullable();
        timestamps(t);
        t.unique(['entity_type', 'key']);
      });

      await knex.schema.createTable('job_runs', (t) => {
        t.string('name', 100).primary();
        t.string('last_run_at', 32).nullable();
        t.string('last_status', 20).nullable();
        t.text('last_message').nullable();
      });
    },
    async down(knex) {
      for (const table of [
        'job_runs',
        'custom_field_definitions',
        'attachments',
        'notifications',
        'audit_log',
        'settings',
        'one_time_tokens',
        'api_tokens',
        'sessions',
        'user_roles',
        'roles',
        'users',
      ]) {
        await knex.schema.dropTableIfExists(table);
      }
    },
  },
];
