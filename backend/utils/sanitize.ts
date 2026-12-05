export function assertPlainString(value: unknown, fieldName: string): string {
  if (typeof value !== 'string') {
    const err = new Error(`${fieldName} must be a valid string.`) as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    const err = new Error(`${fieldName} is required.`) as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }
  return trimmed;
}

export function optionalPlainString(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    const err = new Error('Invalid text input type.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }
  return value.trim();
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
