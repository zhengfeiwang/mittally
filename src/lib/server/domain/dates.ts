const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_PATTERN = /^(\d{4})-(\d{2})$/;
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function isLeapYear(year: number): boolean {
	return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
	return month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1];
}

export function isValidDate(date: string): boolean {
	const match = DATE_PATTERN.exec(date);
	if (!match) return false;
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

const shanghaiFormatter = new Intl.DateTimeFormat('en-CA', {
	timeZone: 'Asia/Shanghai',
	year: 'numeric',
	month: '2-digit',
	day: '2-digit'
});

export function todayShanghai(now: Date = new Date()): string {
	return shanghaiFormatter.format(now);
}

export function isFutureDate(date: string, now: Date = new Date()): boolean {
	return date > todayShanghai(now);
}

export function monthBounds(month: string): { start: string; end: string } {
	const match = MONTH_PATTERN.exec(month);
	const monthNumber = match ? Number(match[2]) : 0;
	if (!match || monthNumber < 1 || monthNumber > 12) {
		throw new RangeError(`invalid month, expected YYYY-MM: ${month}`);
	}
	const lastDay = String(daysInMonth(Number(match[1]), monthNumber)).padStart(2, '0');
	return { start: `${month}-01`, end: `${month}-${lastDay}` };
}
