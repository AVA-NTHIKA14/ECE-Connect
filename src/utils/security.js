/**
 * ECE Connect — Input sanitization.
 *
 * Text is stored as typed, with three steps only:
 *   1. trim surrounding whitespace,
 *   2. remove control characters that cannot be typed (NUL, bell, etc.),
 *   3. enforce length limits.
 *
 * Regular expressions that strip "tags" or "on…=" sequences are NOT used. They corrupted
 * technical text ("Vcontrol=5V" became "Vc"). React escapes all text it renders, and the
 * app renders no raw HTML (no dangerouslySetInnerHTML), so markup is shown as plain text.
 */

/**
 * Sanitizes single-line user input (titles, short labels).
 * Newlines and tabs become single spaces.
 *
 * @param {string} input
 * @param {number} maxLength
 * @returns {string}
 */
export function sanitizeTitle(input, maxLength = 120) {
  if (!input || typeof input !== 'string') return '';
  const cleaned = input
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .trim();
  return cleaned.slice(0, maxLength);
}

/**
 * Sanitizes multi-line input (descriptions, messages, notes).
 * Paragraph breaks are kept; CRLF becomes LF.
 *
 * @param {string} input
 * @param {number} maxLength
 * @returns {string}
 */
export function sanitizeMultiline(input, maxLength = 3000) {
  if (!input || typeof input !== 'string') return '';
  const cleaned = input
    .replace(/\r\n/g, '\n')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .trim();
  return cleaned.slice(0, maxLength);
}

/**
 * Sanitizes lab rooms, classroom codes, and equipment identifiers.
 * Only letters, digits, spaces and the characters - ( ) . , / are kept, because these
 * values are short codes, not free text.
 *
 * @param {string} input
 * @param {number} maxLength
 * @returns {string}
 */
export function sanitizeRoomOrCode(input, maxLength = 60) {
  if (!input || typeof input !== 'string') return '';
  const cleaned = input
    .replace(/[^a-zA-Z0-9\s\-().,/]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, maxLength);
}
