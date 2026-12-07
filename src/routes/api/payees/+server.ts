import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { findOrCreatePayee, listPayees } from '$lib/server/services/payees';
import type { RequestHandler } from './$types';

const createSchema = z.object({ name: z.string() });

export const GET: RequestHandler = async ({ url }) => {
	try {
		const includeArchived = url.searchParams.get('includeArchived') !== 'false';
		return json({ payees: await listPayees(await getDb(), includeArchived) });
	} catch (err) {
		return handleApiError(err);
	}
};

export const POST: RequestHandler = async ({ request }) => {
	try {
		requireCsrfHeader(request);
		const body = createSchema.parse(await parseJsonBody(request));
		const result = await findOrCreatePayee(await getDb(), body.name);
		return json(result, { status: result.created ? 201 : 200 });
	} catch (err) {
		return handleApiError(err);
	}
};
