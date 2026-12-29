/**
 * An error raised by a rule engine while sanitising a definition.
 *
 * The rule engines — data validation, conditional formatting, tables, charts —
 * know nothing about HTTP, and they should not. But the errors they raise are
 * about the *request*, not about the server: an overlapping table or a chart
 * series outside its own range is something the caller did wrong, and it must
 * come back as a 400 with an explanation.
 *
 * Without this marker those errors carried no status code, so the error
 * middleware defaulted them to 500 and the user saw "An unexpected error
 * occurred" — which both hides the real reason and makes a bad request look like
 * a server fault in the logs. That is what the real-Chromium suite caught.
 *
 * The marker is deliberately explicit rather than "any error without a status
 * code is a 400". The latter would silently reclassify a genuine bug — a
 * TypeError, a null dereference — as user error and hide it forever.
 */

export const RULE_ERROR_STATUS = 400;

/**
 * @param {string} message A message suitable for an API response.
 * @returns {Error} An error carrying the HTTP status a bad request deserves.
 */
export function ruleError(message) {
  const error = new Error(message);
  error.statusCode = RULE_ERROR_STATUS;
  error.code = 'RULE_INVALID';
  return error;
}

/**
 * Whether an error is one this module raised.
 *
 * @param {*} error
 * @returns {boolean}
 */
export function isRuleError(error) {
  return Boolean(error) && error.code === 'RULE_INVALID' && error.statusCode === RULE_ERROR_STATUS;
}
