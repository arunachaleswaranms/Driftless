import { fitsUtf8Bytes } from './encoding.js';

export const MAX_CHAT_TEXT_BYTES = 320;

// LF is the only permitted C0/C1 character. Under Unicode mode the surrogate
// range matches lone UTF-16 code units while leaving valid scalar pairs intact.
const UNSUPPORTED_CHARACTER = /(?!\n)[\p{Cc}\uD800-\uDFFF\p{Bidi_Control}]/u;
const WHITE_SPACE_ONLY = /^\p{White_Space}*$/u;

/** Character policy shared by wire validation and local composer feedback. */
export function hasUnsupportedChatCharacters(value: string): boolean {
  return UNSUPPORTED_CHARACTER.test(value);
}

export function isChatText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    fitsUtf8Bytes(value, MAX_CHAT_TEXT_BYTES) &&
    !hasUnsupportedChatCharacters(value) &&
    !WHITE_SPACE_ONLY.test(value)
  );
}
