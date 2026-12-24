import { ApiError, apiErrorCode } from '@/api/client';

/**
 * True when our API looked at a change and refused it: a 4xx with an error of
 * its own. PUT /api/roles/:id, PUT /api/team/members/:id and
 * POST /api/billing/subscription refuse before they store anything. After every other failure (no answer, a 5xx, a page from
 * something on the way) the change may have been stored all the same.
 */
export const isRefusal = (err: unknown): boolean => err instanceof ApiError && err.status < 500 && apiErrorCode(err) !== null;
