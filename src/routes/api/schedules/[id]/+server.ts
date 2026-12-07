import { json } from '@sveltejs/kit';
import { z } from 'zod';
import { getDb } from '$lib/server/db/connection';
import {
	handleApiError,
	parseJsonBody,
	requireCsrfHeader,
	requireIfVersion
} from '$lib/server/http';
import { AppError } from '$lib/server/services/errors';
import {
	deleteSchedule,
	getSchedule,
	setScheduleActive,
	updateSchedule
} from '$lib/server/services/schedules';
import type { RequestHandler } from './$types';

const lineSchema = z.object({
	direction: z.enum(['out', 'in']).optional(),
	amount: z.string(),
	categoryId: z.string().nullable().optional(),
	memo: z.string().nullable().optional(),
	tagIds: z.array(z.string()).optional(),
	newTagNames: z.array(z.string()).optional()
});

const patchSchema = z.union([
	z.object({ active: z.boolean() }).strict(),
	z.object({
		kind: z.enum(['ordinary', 'transfer']),
		accountId: z.string(),
		toAccountId: z.string().nullable().optional(),
		direction: z.enum(['out', 'in']).optional(),
		amount: z.string(),
		payee: z.string().optional(),
		notes: z.string().optional(),
		categoryId: z.string().nullable().optional(),
		tagIds: z.array(z.string()).optional(),
		newTagNames: z.array(z.string()).optional(),
		lines: z.array(lineSchema).optional(),
		frequency: z.enum(['once', 'daily', 'weekly', 'monthly', 'yearly']),
		interval: z.number().int().positive().optional(),
		anchorDate: z.string(),
		endDate: z.string().nullable().optional(),
		endAfterCount: z.number().int().positive().nullable().optional(),
		workingDayRule: z.enum(['none', 'previous', 'next']).optional(),
		active: z.boolean().optional(),
		version: z.number().int().positive().optional()
	})
]);

export const GET: RequestHandler = async ({ params }) => {
	try {
		const schedule = await getSchedule(await getDb(), params.id);
		if (!schedule) throw new AppError('NOT_FOUND', 'Schedule not found');
		return json({ schedule });
	} catch (err) {
		return handleApiError(err);
	}
};

export const PATCH: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		const body = patchSchema.parse(await parseJsonBody(request));
		if (!('kind' in body)) {
			const schedule = await setScheduleActive(await getDb(), params.id, body.active);
			return json({ schedule });
		}
		const expectedVersion = requireIfVersion(request, body.version);
		const schedule = await updateSchedule(await getDb(), params.id, body, expectedVersion);
		return json({ schedule });
	} catch (err) {
		return handleApiError(err);
	}
};

export const DELETE: RequestHandler = async ({ params, request }) => {
	try {
		requireCsrfHeader(request);
		await deleteSchedule(await getDb(), params.id);
		return new Response(null, { status: 204 });
	} catch (err) {
		return handleApiError(err);
	}
};
