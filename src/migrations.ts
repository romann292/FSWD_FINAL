import { MigrationInterface, QueryRunner } from "typeorm";
import { present } from "./sky";
/** The inherited schema. IF NOT EXISTS adopts databases made by the starter. */
export class Baseline1767100000000 implements MigrationInterface {
  name = "Baseline1767100000000";
  async up(q: QueryRunner) {
    await q.query(
      `CREATE TABLE IF NOT EXISTS campaign (id varchar PRIMARY KEY, state text NOT NULL)`,
    );
    await q.query(`CREATE TABLE IF NOT EXISTS decision (
      seq serial PRIMARY KEY, campaign varchar NOT NULL REFERENCES campaign(id),
      version integer NOT NULL, actor varchar NOT NULL, key varchar NOT NULL,
      command text NOT NULL, snapshot text NOT NULL, "at" varchar NOT NULL,
      UNIQUE(campaign,version), UNIQUE(campaign,key))`);
  }
  async down(q: QueryRunner) {
    await q.query("DROP TABLE decision");
    await q.query("DROP TABLE campaign");
  }
}
/** Binds each campaign to its catalogue and makes the journal append-only. */
export class Custody1767200000000 implements MigrationInterface {
  name = "Custody1767200000000";
  async up(q: QueryRunner) {
    await q.query(
      `ALTER TABLE campaign ADD COLUMN version integer, ADD COLUMN world text`,
    );
    await q.query(
      `UPDATE campaign SET version = (state::json->>'version')::integer, world = $1`,
      [
        JSON.stringify({
          ...present,
          origin: "backfilled when the database was upgraded",
        }),
      ],
    );
    await q.query(`ALTER TABLE campaign ALTER COLUMN version SET NOT NULL,
      ALTER COLUMN world SET NOT NULL,
      ADD CONSTRAINT campaign_name CHECK (id ~ '^[a-z0-9-]{1,40}$'),
      ADD CONSTRAINT campaign_version CHECK (version >= 1)`);
    await q.query(`ALTER TABLE decision ADD COLUMN response text,
      ADD COLUMN "catalogueId" varchar, ADD COLUMN "modelId" varchar,
      ADD COLUMN request varchar,
      ADD CONSTRAINT decision_version CHECK (version >= 1),
      ADD CONSTRAINT decision_actor CHECK (actor IN ('director','observer','analyst'))`);
    await q.query(`CREATE FUNCTION keep_journal() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'The decision journal is append-only'; END $$`);
    await q.query(`CREATE TRIGGER decision_is_final BEFORE UPDATE OR DELETE ON decision
      FOR EACH ROW EXECUTE FUNCTION keep_journal()`);
    await q.query(`CREATE TRIGGER decision_not_truncated BEFORE TRUNCATE ON decision
      FOR EACH STATEMENT EXECUTE FUNCTION keep_journal()`);
  }
  async down(q: QueryRunner) {
    await q.query("DROP TRIGGER decision_not_truncated ON decision");
    await q.query("DROP TRIGGER decision_is_final ON decision");
    await q.query("DROP FUNCTION keep_journal()");
    await q.query(`ALTER TABLE decision DROP CONSTRAINT decision_version,
      DROP CONSTRAINT decision_actor, DROP COLUMN response,
      DROP COLUMN "catalogueId", DROP COLUMN "modelId", DROP COLUMN request`);
    await q.query(`ALTER TABLE campaign DROP CONSTRAINT campaign_name,
      DROP CONSTRAINT campaign_version, DROP COLUMN version, DROP COLUMN world`);
  }
}
