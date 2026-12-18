# db

Postgres schema in `schema.sql`. Money is `numeric`, never float. The ledger, fills, agent journal and admin log are append-only, enforced by triggers. Migrations will be cut from this file once the app is wired up.
