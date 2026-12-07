import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DbClient } from '$lib/server/db/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '$lib/server/db/connection';
import {
	changeOwnerPassword,
	hashPassword,
	isPasswordConfigured,
	login,
	logout,
	resetLoginRateLimits,
	setOwnerPassword,
	validateSession,
	verifyPassword
} from '$lib/server/services/auth';
import { AppError } from '$lib/server/services/errors';

let dir: string;
let db: DbClient;

beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'mittally-m6-auth-'));
	db = openDatabase(path.join(dir, 'test.sqlite'));
	resetLoginRateLimits();
});

afterEach(async () => {
	await db.close();
	rmSync(dir, { recursive: true, force: true });
	resetLoginRateLimits();
});

describe('M6 Auth — argon2id, sessions, rate limiting, and password rotation', () => {
	it('hashes and verifies passwords with argon2id and enforces minimum length', () => {
		expect(() => hashPassword('short')).toThrow(AppError);

		const encoded = hashPassword('correct-horse-battery');
		expect(encoded.startsWith('argon2id$m=65536,t=3,p=1$')).toBe(true);
		expect(verifyPassword('correct-horse-battery', encoded)).toBe(true);
		expect(verifyPassword('wrong-password', encoded)).toBe(false);
		expect(verifyPassword('correct-horse-battery', 'malformed')).toBe(false);
	});

	it('creates 256-bit sessions, rolls expiry forward, and revokes on logout', async () => {
		const t0 = new Date('2026-10-01T10:00:00Z');
		expect(await isPasswordConfigured(db)).toBe(false);

		await setOwnerPassword(db, 'owner-pass-123', { now: t0 });
		expect(await isPasswordConfigured(db)).toBe(true);

		const { token } = await login(db, 'owner-pass-123', '127.0.0.1', t0);
		expect(token.length).toBeGreaterThanOrEqual(40);
		expect(await validateSession(db, token, t0)).toBe(true);

		// 20 days later -> still valid and rolls expiry forward by another 30 days
		const t20 = new Date(t0.getTime() + 20 * 24 * 60 * 60 * 1000);
		expect(await validateSession(db, token, t20)).toBe(true);

		// 45 days after t0 (25 days after rolling refresh at t20) -> still valid
		const t45 = new Date(t0.getTime() + 45 * 24 * 60 * 60 * 1000);
		expect(await validateSession(db, token, t45)).toBe(true);

		// 40 days after t45 without activity -> expired
		const t85 = new Date(t45.getTime() + 40 * 24 * 60 * 60 * 1000);
		expect(await validateSession(db, token, t85)).toBe(false);

		// Logout revokes immediately
		const { token: token2 } = await login(db, 'owner-pass-123', '127.0.0.1', t0);
		expect(await validateSession(db, token2, t0)).toBe(true);
		await logout(db, token2);
		expect(await validateSession(db, token2, t0)).toBe(false);
	});

	it('rate-limits after 10 failed login attempts and unlocks after 15 minutes', async () => {
		const t0 = new Date('2026-10-01T10:00:00Z');
		await setOwnerPassword(db, 'owner-pass-123', { now: t0 });

		for (let i = 0; i < 9; i++) {
			try {
				await login(db, 'wrong-pass', '10.0.0.5', t0);
				expect.unreachable('should fail');
			} catch (err) {
				expect((err as AppError).code).toBe('UNAUTHENTICATED');
			}
		}

		// 10th failure triggers 429 RATE_LIMITED
		try {
			await login(db, 'wrong-pass', '10.0.0.5', t0);
			expect.unreachable('should rate-limit');
		} catch (err) {
			expect((err as AppError).code).toBe('RATE_LIMITED');
			expect((err as AppError).status).toBe(429);
		}

		// Even the right password is blocked during lockout
		await expect(
			login(db, 'owner-pass-123', '10.0.0.5', new Date(t0.getTime() + 60_000))
		).rejects.toThrow(AppError);

		// After 16 minutes, login succeeds again
		const t16 = new Date(t0.getTime() + 16 * 60 * 1000);
		const res = await login(db, 'owner-pass-123', '10.0.0.5', t16);
		expect(await validateSession(db, res.token, t16)).toBe(true);
	});

	it('changing password revokes other sessions while preserving the active session', async () => {
		const t0 = new Date('2026-10-01T10:00:00Z');
		await setOwnerPassword(db, 'initial-pass-1', { now: t0 });

		const s1 = await login(db, 'initial-pass-1', 'ip-1', t0);
		const s2 = await login(db, 'initial-pass-1', 'ip-2', t0);

		await changeOwnerPassword(
			db,
			{ currentPassword: 'initial-pass-1', newPassword: 'rotated-pass-2' },
			s1.token,
			t0
		);

		expect(await validateSession(db, s1.token, t0)).toBe(true);
		expect(await validateSession(db, s2.token, t0)).toBe(false);

		// SSH reset-password revokes every session
		await setOwnerPassword(db, 'emergency-reset-3', { now: t0 });
		expect(await validateSession(db, s1.token, t0)).toBe(false);
	});
});
