import { json } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => {
	// Lightweight DB ping — never exposes transaction contents or secrets (SEC-01)
	const db = getDb();
	db.prepare('SELECT 1').get();
	return json({ ok: true });
};
