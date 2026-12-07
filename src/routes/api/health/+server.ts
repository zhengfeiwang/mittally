import { json } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
	// Lightweight DB ping — never exposes transaction contents or secrets (SEC-01)
	const db = await getDb();
	await db.queryOne('SELECT 1');
	return json({ ok: true });
};
