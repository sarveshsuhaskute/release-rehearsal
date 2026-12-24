import { describe, expect, it } from 'vitest';
import { splitStatements } from '../../src/migration-check.ts';
import { parseQueries } from '../../src/postgres.ts';

describe('splitting a migration into statements', () => {
  it('ignores semicolons in quotes, comments and function bodies', () => {
    const sql = `-- first; not a statement
INSERT INTO a VALUES ('x; y', 'it''s; fine'); /* ; */
CREATE FUNCTION f() RETURNS trigger AS $body$ BEGIN a; b; END $body$ LANGUAGE plpgsql;
UPDATE "odd;name" SET x = 1
;; -- the end;`;
    const parts = splitStatements(sql);
    expect(parts).toHaveLength(3);
    expect(parts[0]).toContain("'it''s; fine')");
    expect(parts[1]).toContain('a; b; END $body$ LANGUAGE plpgsql;');
    expect(parts[2]).toContain('"odd;name"');
  });

  it('finds nothing in an empty script', () => expect(splitStatements('-- nothing\n;')).toEqual([]));
});

describe('reading queries from the server log', () => {
  it('joins lines, reads values and keeps each query once', () => {
    expect(parseQueries([
      'LOG:  00000: execute <unnamed>: SELECT *', '  FROM a', ' WHERE b = $1 AND c = $2 AND d = $3',
      "DETAIL:  Parameters: $1 = 'it''s', $2 = NULL, $3 = '5'", 'LOCATION:  exec_execute_message, postgres.c:2243',
      'LOG:  00000: statement: UPDATE a SET b = 1', 'LOCATION:  exec_simple_query, postgres.c:1078',
      'LOG:  00000: statement: UPDATE a SET b = 1',
      'LOG:  00000: statement: BEGIN', 'LOG:  00000: statement: SELECT * FROM pg_class', 'ERROR:  42703: column "x" does not exist',
    ])).toEqual([
      { sql: 'SELECT *\n  FROM a\n WHERE b = $1 AND c = $2 AND d = $3', values: ["it's", null, '5'] },
      { sql: 'UPDATE a SET b = 1', values: [] },
    ]);
  });
});
