import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import { handleApiError, parseJsonBody, requireCsrfHeader } from '$lib/server/http';
import { findOrCreateTag, listTags } from '$lib/server/services/tags';
import type { RequestHandler } from './$types';

const createTagSchema = z.object({
	name: z.string()
});

export const GET: RequestHandler = async ({ url }) => {
	try {
		const includeArchived = url.searchParams.get('includeArchived') !== 'false';
		return json({ tags: await listTags(await getDb(), includeArchived) });
	} catch (err) {
		return handleApiError(err);
	}
};

export const POST: RequestHandler = async ({ request }) => {
	try {
		requireCsrfHeader(request);
		const body = createTagSchema.parse(await parseJsonBody(request));
		const result = await findOrCreateTag(await getDb(), body.name);
		return json(result, { status: result.created ? 201 : 200 });
	} catch (err) {
		return handleApiError(err);
	}
};
