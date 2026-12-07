export type SqlDialect = 'sqlite' | 'postgres';

export interface DbClient {
	readonly dialect: SqlDialect;
	readonly sqlitePath?: string;
	query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
	queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
	execute(sql: string, params?: unknown[]): Promise<{ rowCount: number }>;
	transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
	close(): Promise<void>;
}

/**
 * Converts standard `?` positional placeholders to PostgreSQL `$1, $2, ...`
 * while skipping single-quoted string literals and SQL comments.
 */
export function toPgPlaceholders(sql: string): string {
	let out = '';
	let index = 0;
	let inSingleQuote = false;
	let inLineComment = false;
	let inBlockComment = false;

	for (let i = 0; i < sql.length; i++) {
		const ch = sql[i];
		const next = sql[i + 1];

		if (inLineComment) {
			out += ch;
			if (ch === '\n') inLineComment = false;
			continue;
		}
		if (inBlockComment) {
			out += ch;
			if (ch === '*' && next === '/') {
				out += next;
				i++;
				inBlockComment = false;
			}
			continue;
		}
		if (inSingleQuote) {
			out += ch;
			if (ch === "'" && next === "'") {
				out += next;
				i++;
			} else if (ch === "'") {
				inSingleQuote = false;
			}
			continue;
		}

		if (ch === '-' && next === '-') {
			out += ch + next;
			i++;
			inLineComment = true;
			continue;
		}
		if (ch === '/' && next === '*') {
			out += ch + next;
			i++;
			inBlockComment = true;
			continue;
		}
		if (ch === "'") {
			out += ch;
			inSingleQuote = true;
			continue;
		}
		if (ch === '?') {
			index++;
			out += `$${index}`;
			continue;
		}

		out += ch;
	}

	return out;
}
