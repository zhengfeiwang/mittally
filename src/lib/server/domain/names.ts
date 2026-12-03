// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export function normalizeName(input: string): string {
	return input.trim().normalize('NFC').toLowerCase();
}

export type NameValidationResult =
	{ ok: true; display: string; normalized: string } | { ok: false; error: string };

export function validateEntityName(input: string, label: string): NameValidationResult {
	const display = input.trim();
	if (!display) {
		return { ok: false, error: `${label} is required` };
	}
	if (CONTROL_CHARS.test(display)) {
		return { ok: false, error: `${label} cannot contain control characters` };
	}
	return { ok: true, display, normalized: normalizeName(display) };
}

export function validateTagName(input: string): NameValidationResult {
	const base = validateEntityName(input, 'Tag name');
	if (!base.ok) return base;
	if (base.display.includes('#')) {
		return { ok: false, error: 'Tag name cannot contain #' };
	}
	return base;
}
