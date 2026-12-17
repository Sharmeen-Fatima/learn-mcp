// The throwaway Postgres every test run starts (see global-setup.ts). Test-only credentials.
export const testDatabasePort = 54355;
export const testDatabaseUrl = `postgres://postgres:test-only@127.0.0.1:${testDatabasePort}/postgres`;
