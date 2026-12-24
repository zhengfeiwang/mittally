const shanghaiFormatter = new Intl.DateTimeFormat('en-CA', {
	timeZone: 'Asia/Shanghai',
	year: 'numeric',
	month: '2-digit',
	day: '2-digit'
});

/**
 * Returns today's calendar date (YYYY-MM-DD) in Asia/Shanghai.
 * Safe to call in both browser and server environments.
 *
 * Intentionally pinned to Asia/Shanghai rather than the browser's local OS timezone
 * so client defaults stay aligned with server-side validation (`isFutureDate`),
 * scheduled occurrences, reports, and the China working-day calendar.
 */
export function todayShanghai(now: Date = new Date()): string {
	return shanghaiFormatter.format(now);
}
