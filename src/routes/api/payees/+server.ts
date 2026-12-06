import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { findOrCreatePayee, listPayees } from '$lib/server/services/payees';
import type { RequestHandler } from './$types';

const createSchema = z.object({ name: z.string() });

export const GET: RequestHandler = ({ url }) => {
	try {
		const includeArchived = url.searchParams.get('includeArchived') !== 'false';
		return json({ payees: listPayees(getDb(), includeArchived) });
	} catch (err) {
		return handleApiError(err);
	}
};

export const POST: RequestHandler = async ({ request }) => {
	try {
		requireCsrfHeader(request);
		const body = createSchema.parse(await parseJsonBody(request));
		const result = findOrCreatePayee(getDb(), body.name);
		return json(result, { status: result.created ? 201 : 200 });
	} catch (err) {
		return handleApiError(err);
	}
};
