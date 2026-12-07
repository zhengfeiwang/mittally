import { json, redirect, type Handle } from '@sveltejs/kit';
import { getDb } from '$lib/server/db/connection';
import { isAuthEnforced, SESSION_COOKIE_NAME, validateSession } from '$lib/server/services/auth';

const PUBLIC_PATHS = new Set(['/login', '/api/auth/login', '/api/auth/logout', '/api/health']);

export async function init(): Promise<void> {
	await getDb();
}

export const handle: Handle = async ({ event, resolve }) => {
	const db = await getDb();
	const authEnforced = await isAuthEnforced(db);
	const token = event.cookies.get(SESSION_COOKIE_NAME) ?? null;
	const authenticated = token ? await validateSession(db, token) : false;

	event.locals = {
		authenticated,
		authEnforced,
		sessionToken: authenticated ? token : null
	};

	const pathname = event.url.pathname;

	if (pathname === '/login') {
		if (!authEnforced || authenticated) {
			throw redirect(303, '/');
		}
		return resolve(event);
	}

	if (authEnforced && !authenticated && !PUBLIC_PATHS.has(pathname)) {
		if (pathname.startsWith('/api/')) {
			return json(
				{ error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } },
				{ status: 401 }
			);
		}
		throw redirect(303, '/login');
	}

	return resolve(event);
};
