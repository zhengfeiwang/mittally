import { argon2Sync, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { DbClient } from '../db/client.ts';
import { AppError } from './errors.ts';

export const SESSION_COOKIE_NAME = 'mittally_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days rolling
const ROLLING_REFRESH_THRESHOLD_MS = 60 * 60 * 1000; // refresh expiry at most once per hour

const ARGON2_MEMORY_KIB = 65_536; // 64 MiB
const ARGON2_PASSES = 3;
const ARGON2_PARALLELISM = 1;
const ARGON2_TAG_LENGTH = 32;
const PASSWORD_MIN_LENGTH = 8;

const OWNER_PASSWORD_KEY = 'owner_password_hash';

const MAX_LOGIN_FAILURES = 10;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

interface RateLimitEntry {
	failures: number;
	lockedUntil: number;
}

const loginRateLimits = new Map<string, RateLimitEntry>();

export function resetLoginRateLimits(): void {
	loginRateLimits.clear();
}

export function hashSessionToken(token: string): string {
	return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function hashPassword(password: string): string {
	if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
		throw new AppError(
			'VALIDATION',
			`Password must be at least ${PASSWORD_MIN_LENGTH} characters`,
			{
				fieldErrors: {
					newPassword: `Password must be at least ${PASSWORD_MIN_LENGTH} characters`
				}
			}
		);
	}
	const nonce = randomBytes(16);
	const derived = argon2Sync('argon2id', {
		message: password,
		nonce,
		memory: ARGON2_MEMORY_KIB,
		passes: ARGON2_PASSES,
		parallelism: ARGON2_PARALLELISM,
		tagLength: ARGON2_TAG_LENGTH
	});
	return `argon2id$m=${ARGON2_MEMORY_KIB},t=${ARGON2_PASSES},p=${ARGON2_PARALLELISM}$${nonce.toString('base64')}$${derived.toString('base64')}`;
}

export function verifyPassword(password: string, encoded: string): boolean {
	const parts = encoded.split('$');
	if (parts.length !== 4 || parts[0] !== 'argon2id') return false;

	const params = new Map<string, number>();
	for (const pair of parts[1].split(',')) {
		const [k, v] = pair.split('=');
		const num = Number(v);
		if (!k || !Number.isInteger(num) || num <= 0) return false;
		params.set(k, num);
	}

	const memory = params.get('m');
	const passes = params.get('t');
	const parallelism = params.get('p');
	if (!memory || !passes || !parallelism) return false;

	const nonce = Buffer.from(parts[2], 'base64');
	const expected = Buffer.from(parts[3], 'base64');
	if (nonce.length === 0 || expected.length === 0) return false;

	const actual = argon2Sync('argon2id', {
		message: password,
		nonce,
		memory,
		passes,
		parallelism,
		tagLength: expected.length
	});

	return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function isPasswordConfigured(db: DbClient): Promise<boolean> {
	const row = await db.queryOne<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', [
		OWNER_PASSWORD_KEY
	]);
	return Boolean(row?.value);
}

/**
 * Auth is enforced whenever:
 * - an owner password has been configured in the database, OR
 * - AUTH_REQUIRED=true, OR
 * - NODE_ENV=production (fail-closed: production can never boot open without a password).
 */
export async function isAuthEnforced(db: DbClient): Promise<boolean> {
	if (await isPasswordConfigured(db)) return true;
	if (process.env.AUTH_REQUIRED === 'true') return true;
	if (process.env.NODE_ENV === 'production') return true;
	return false;
}

export async function setOwnerPassword(
	db: DbClient,
	newPassword: string,
	options: { keepSessionToken?: string | null; now?: Date } = {}
): Promise<void> {
	const now = options.now ?? new Date();
	const ts = now.toISOString();
	const encoded = hashPassword(newPassword);
	const keepHash = options.keepSessionToken ? hashSessionToken(options.keepSessionToken) : null;

	await db.transaction(async (tx) => {
		await tx.execute(
			`INSERT INTO app_settings (key, value, updated_at)
			 VALUES (?, ?, ?)
			 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
			[OWNER_PASSWORD_KEY, encoded, ts]
		);

		if (keepHash) {
			await tx.execute('DELETE FROM sessions WHERE token_hash != ?', [keepHash]);
		} else {
			await tx.execute('DELETE FROM sessions');
		}
	});
}

export async function changeOwnerPassword(
	db: DbClient,
	input: { currentPassword?: string; newPassword: string },
	currentSessionToken: string | null,
	now: Date = new Date()
): Promise<void> {
	const row = await db.queryOne<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', [
		OWNER_PASSWORD_KEY
	]);

	if (row?.value) {
		if (!input.currentPassword || !verifyPassword(input.currentPassword, row.value)) {
			throw new AppError('VALIDATION', 'Current password is incorrect', {
				fieldErrors: { currentPassword: 'Current password is incorrect' }
			});
		}
	}

	await setOwnerPassword(db, input.newPassword, { keepSessionToken: currentSessionToken, now });
}

export async function login(
	db: DbClient,
	password: string,
	clientKey: string,
	now: Date = new Date()
): Promise<{ token: string; expiresAt: string }> {
	const nowMs = now.getTime();
	const key = clientKey || 'default';
	const limit = loginRateLimits.get(key);

	if (limit && limit.lockedUntil > nowMs) {
		const mins = Math.ceil((limit.lockedUntil - nowMs) / 60_000);
		throw new AppError(
			'RATE_LIMITED',
			`Too many failed login attempts. Try again in ${mins} minute(s).`
		);
	}

	const row = await db.queryOne<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', [
		OWNER_PASSWORD_KEY
	]);

	if (!row?.value) {
		throw new AppError(
			'UNAUTHENTICATED',
			'Owner password is not configured yet. Run pnpm reset-password on the server.'
		);
	}

	if (!verifyPassword(password, row.value)) {
		const expiredLockout = Boolean(limit && limit.lockedUntil > 0 && limit.lockedUntil <= nowMs);
		const failures = (expiredLockout ? 0 : (limit?.failures ?? 0)) + 1;
		const lockedUntil = failures >= MAX_LOGIN_FAILURES ? nowMs + LOCKOUT_WINDOW_MS : 0;
		loginRateLimits.set(key, { failures, lockedUntil });
		if (lockedUntil > nowMs) {
			throw new AppError(
				'RATE_LIMITED',
				'Too many failed login attempts. Try again in 15 minute(s).'
			);
		}
		throw new AppError('UNAUTHENTICATED', 'Invalid password');
	}

	loginRateLimits.delete(key);

	const token = randomBytes(32).toString('base64url');
	const tokenHash = hashSessionToken(token);
	const ts = now.toISOString();
	const expiresAt = new Date(nowMs + SESSION_TTL_MS).toISOString();

	await db.transaction(async (tx) => {
		await tx.execute('DELETE FROM sessions WHERE expires_at <= ?', [ts]);
		await tx.execute(
			`INSERT INTO sessions (token_hash, created_at, expires_at, last_seen_at)
			 VALUES (?, ?, ?, ?)`,
			[tokenHash, ts, expiresAt, ts]
		);
	});

	return { token, expiresAt };
}

export async function validateSession(
	db: DbClient,
	token: string | null | undefined,
	now: Date = new Date()
): Promise<boolean> {
	if (!token) return false;
	const tokenHash = hashSessionToken(token);
	const row = await db.queryOne<{ expires_at: string; last_seen_at: string }>(
		'SELECT expires_at, last_seen_at FROM sessions WHERE token_hash = ?',
		[tokenHash]
	);

	if (!row) return false;

	const nowMs = now.getTime();
	const expiresMs = Date.parse(row.expires_at);
	if (Number.isNaN(expiresMs) || expiresMs <= nowMs) {
		await db.execute('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
		return false;
	}

	const lastSeenMs = Date.parse(row.last_seen_at);
	if (Number.isNaN(lastSeenMs) || nowMs - lastSeenMs >= ROLLING_REFRESH_THRESHOLD_MS) {
		const nextExpires = new Date(nowMs + SESSION_TTL_MS).toISOString();
		await db.execute('UPDATE sessions SET expires_at = ?, last_seen_at = ? WHERE token_hash = ?', [
			nextExpires,
			now.toISOString(),
			tokenHash
		]);
	}

	return true;
}

export async function logout(db: DbClient, token: string | null | undefined): Promise<void> {
	if (!token) return;
	await db.execute('DELETE FROM sessions WHERE token_hash = ?', [hashSessionToken(token)]);
}
