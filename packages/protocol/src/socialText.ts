import { fitsUtf8Bytes } from './encoding.js';

export const MAX_CHAT_TEXT_BYTES = 320;

// LF is the only permitted C0/C1 character. Under Unicode mode the surrogate
// range matches lone UTF-16 code units while leaving valid scalar pairs intact.
const UNSUPPORTED_CHARACTER = /(?!\n)[\p{Cc}\uD800-\uDFFF\p{Bidi_Control}]/u;
const WHITE_SPACE_ONLY = /^\p{White_Space}*$/u;

export function isChatText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    fitsUtf8Bytes(value, MAX_CHAT_TEXT_BYTES) &&
    !UNSUPPORTED_CHARACTER.test(value) &&
    !WHITE_SPACE_ONLY.test(value)
  );
}
