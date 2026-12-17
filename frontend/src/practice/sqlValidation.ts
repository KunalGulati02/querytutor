export interface ValidationOutcome {
  ok: boolean;
  message?: string;
}

export interface ValidationOptions {
  allowMutation: boolean;
  allowedDdl?: string[];
}

interface Token {
  value: string;
  depth: number;
  kind: 'word' | 'symbol';
  followedByParen?: boolean;
}

const READ_ONLY_FORBIDDEN_KEYWORDS = new Set([
  'INSERT',
  'UPDATE',
  'DELETE',
  'REPLACE',
  'CREATE',
  'DROP',
  'ALTER',
  'PRAGMA',
  'ATTACH',
  'DETACH',
  'VACUUM',
  'REINDEX',
  'BEGIN',
  'COMMIT',
  'ROLLBACK',
  'SAVEPOINT',
  'RELEASE',
]);

const MUTATION_ALLOWED_VERBS = new Set([
  'INSERT',
  'UPDATE',
  'DELETE',
  'BEGIN',
  'COMMIT',
  'END',
  'ROLLBACK',
  'ROLLBACK TO',
  'SAVEPOINT',
  'RELEASE',
]);

const DDL_PREFIXES = new Set(['CREATE', 'DROP', 'ALTER']);

const ALWAYS_ADMIN_KEYWORDS = new Set(['PRAGMA', 'ATTACH', 'DETACH', 'VACUUM', 'REINDEX']);

function splitStatements(sql: string): Token[][] {
  const statements: Token[][] = [];
  let current: Token[] = [];
  let depth = 0;
  let i = 0;
  const n = sql.length;

  const pushStatement = () => {
    if (current.length > 0) {
      statements.push(current);
      current = [];
    }
  };

  while (i < n) {
    const ch = sql[i];

    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (ch === '-' && sql[i + 1] === '-') {
      i += 2;
      while (i < n && sql[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    if (ch === '/' && sql[i + 1] === '*') {
      i += 2;
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) {
        i += 1;
      }
      i += 2;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      i += 1;
      while (i < n) {
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      current.push({ value: quote, depth, kind: 'symbol' });
      continue;
    }

    if (ch === '[') {
      i += 1;
      while (i < n && sql[i] !== ']') {
        i += 1;
      }
      i += 1;
      current.push({ value: '[]', depth, kind: 'symbol' });
      continue;
    }

    if (ch === '(') {
      if (current.length > 0 && current[current.length - 1].kind === 'word') {
        current[current.length - 1].followedByParen = true;
      }
      depth += 1;
      i += 1;
      continue;
    }

    if (ch === ')') {
      depth = Math.max(0, depth - 1);
      i += 1;
      continue;
    }

    if (ch === ';' && depth === 0) {
      pushStatement();
      i += 1;
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      let end = i + 1;
      while (end < n && /[A-Za-z0-9_$]/.test(sql[end])) {
        end += 1;
      }
      current.push({
        value: sql.slice(i, end).toUpperCase(),
        depth,
        kind: 'word',
      });
      i = end;
      continue;
    }

    current.push({ value: ch, depth, kind: 'symbol' });
    i += 1;
  }

  pushStatement();
  return statements;
}

function classifyStatement(tokens: Token[]): string {
  const w0 = tokens[0]?.kind === 'word' ? tokens[0].value : '';
  const w1 = tokens[1]?.kind === 'word' ? tokens[1].value : '';
  const w2 = tokens[2]?.kind === 'word' ? tokens[2].value : '';

  if (w0 === 'ROLLBACK' && w1 === 'TO') {
    return 'ROLLBACK TO';
  }
  if (w0 === 'CREATE' && w1 === 'UNIQUE' && w2 === 'INDEX') {
    return 'CREATE INDEX';
  }
  if ((w0 === 'CREATE' || w0 === 'DROP' || w0 === 'ALTER') && w1) {
    return `${w0} ${w1}`;
  }
  return w0;
}

export function extractStatementKinds(sql: string): string[] {
  return splitStatements(sql).map(classifyStatement).filter(Boolean);
}

export function findMissingRequiredStatement(sql: string, required: string[]): string | null {
  if (required.length === 0) {
    return null;
  }
  const actualKinds = extractStatementKinds(sql);
  let cursor = 0;
  for (const req of required) {
    const normalizedReq = req.trim().toUpperCase();
    const idx = actualKinds.indexOf(normalizedReq, cursor);
    if (idx === -1) {
      return normalizedReq;
    }
    cursor = idx + 1;
  }
  return null;
}

export function validateLearnerSql(
  sql: string,
  options: boolean | ValidationOptions,
): ValidationOutcome {
  const opts: ValidationOptions =
    typeof options === 'boolean' ? { allowMutation: options } : options;
  const allowedDdlSet = new Set((opts.allowedDdl ?? []).map((s) => s.trim().toUpperCase()));

  const statements = splitStatements(sql);
  if (statements.length === 0) {
    return { ok: false, message: 'Please enter a SQL statement.' };
  }

  if (!opts.allowMutation && allowedDdlSet.size === 0) {
    if (statements.length > 1) {
      return {
        ok: false,
        message: 'Only a single SELECT query (or WITH ... SELECT) is allowed for this exercise.',
      };
    }

    const tokens = statements[0];
    const firstWord = tokens[0];
    if (!firstWord || firstWord.kind !== 'word' || (firstWord.value !== 'SELECT' && firstWord.value !== 'WITH')) {
      return {
        ok: false,
        message: 'Only SELECT queries (including WITH ... SELECT) are allowed for this exercise.',
      };
    }

    let caseDepth = 0;
    for (const tok of tokens) {
      if (tok.kind !== 'word') {
        continue;
      }
      if (tok.value === 'CASE') {
        caseDepth += 1;
        continue;
      }
      if (tok.value === 'END') {
        if (caseDepth > 0) {
          caseDepth -= 1;
          continue;
        }
        if (tok.depth === 0) {
          return {
            ok: false,
            message: 'Statement keyword "END" is not allowed in a read-only exercise.',
          };
        }
        continue;
      }
      if (tok.depth === 0 && READ_ONLY_FORBIDDEN_KEYWORDS.has(tok.value)) {
        if (tok.value === 'REPLACE' && tok.followedByParen) {
          continue;
        }
        return {
          ok: false,
          message: `Statement keyword "${tok.value}" is not allowed in a read-only exercise.`,
        };
      }
    }

    return { ok: true };
  }

  if (!opts.allowMutation && allowedDdlSet.size > 0) {
    for (const tokens of statements) {
      const kind = classifyStatement(tokens);
      if (!kind || !allowedDdlSet.has(kind)) {
        const allowedList = Array.from(allowedDdlSet).join(', ');
        return {
          ok: false,
          message: `Only ${allowedList} statements are allowed for this exercise ("${kind || 'unknown'}" is blocked).`,
        };
      }
    }
    return { ok: true };
  }

  for (const tokens of statements) {
    const firstWord = tokens[0];
    const kind = classifyStatement(tokens);
    if (!firstWord || firstWord.kind !== 'word') {
      return { ok: false, message: 'Could not recognize the SQL statement.' };
    }
    if (!MUTATION_ALLOWED_VERBS.has(kind) && !allowedDdlSet.has(kind)) {
      return {
        ok: false,
        message: `Statement "${kind}" is not allowed in this exercise.`,
      };
    }
    for (const tok of tokens) {
      if (tok.kind !== 'word' || tok.depth !== 0) {
        continue;
      }
      if (ALWAYS_ADMIN_KEYWORDS.has(tok.value)) {
        return {
          ok: false,
          message: `Statement keyword "${tok.value}" is not allowed in practice exercises.`,
        };
      }
      if (DDL_PREFIXES.has(tok.value) && !allowedDdlSet.has(kind)) {
        return {
          ok: false,
          message: `Schema statement "${kind}" is not allowed in this exercise.`,
        };
      }
    }
  }

  return { ok: true };
}
