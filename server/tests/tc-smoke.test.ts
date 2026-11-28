import { PostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';

describe('testcontainers smoke', () => {
  jest.setTimeout(120_000);
  it('starts postgres and answers', async () => {
    const container = await new PostgreSqlContainer('postgres:17-alpine').start();
    const client = new pg.Client({ connectionString: container.getConnectionUri() });
    await client.connect();
    const r = await client.query('select 1 as ok');
    expect(r.rows[0].ok).toBe(1);
    await client.end();
    await container.stop();
  });
});
