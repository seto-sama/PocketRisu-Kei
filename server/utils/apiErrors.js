import codes from '../../shared/apiErrorCodes.json' with { type: 'json' };
import defaultMessages from '../../shared/apiErrorMessages.json' with { type: 'json' };
import { isBusyError } from '../sqlite.js';

for (const code of Object.values(codes)) {
    if (typeof defaultMessages[code] !== 'string' || !defaultMessages[code]) {
        throw new Error(`Missing default API error message for ${code}`);
    }
}
Object.freeze(defaultMessages);

function apiErrorMessage(code) {
    return defaultMessages[code] || 'Request failed';
}

function createApiError(code, statusCode, details) {
    const error = new Error(apiErrorMessage(code));
    error.code = code;
    error.statusCode = statusCode;
    error.details = details;
    return error;
}

// SQLite lock contention reaches clients as a stable, retryable API error.
function normalizeApiError(error) {
    return isBusyError(error) ? createApiError(codes.DATABASE_LOCKED, 503) : error;
}

function sendApiError(res, status, code, details) {
    return res.status(status).json({
        error: apiErrorMessage(code),
        code,
        ...(details ? { details } : {}),
    });
}

export { apiErrorMessage, codes, createApiError, normalizeApiError, sendApiError };
