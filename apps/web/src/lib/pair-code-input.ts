/** The code field of device pairing, shared by the web app and the mobile app. */
import { PAIR_CHANNEL_DIGITS, pairCodeDigits } from "@skysend/crypto";

/**
 * Formats what was typed as `CCC-PPPP-PPPK` while it is typed. Every code of an instance has
 * the same length, its channel `channelDigits` long (from /api/config), so the hyphens always
 * go at the same places. A missing digit leaves the code incomplete and an extra one stays in
 * the last group, so neither moves the code into another channel. A few digits past a code are
 * kept, so one typed twice is seen and not cut off.
 */
export function formatCodeInput(
  value: string,
  channelDigits: number = PAIR_CHANNEL_DIGITS,
): string {
  const max = pairCodeDigits(channelDigits) + 4;
  const digits = value.normalize("NFKC").replace(/\D/g, "").slice(0, max);
  const split = channelDigits + 4;
  return [digits.slice(0, channelDigits), digits.slice(channelDigits, split), digits.slice(split)]
    .filter(Boolean)
    .join("-");
}

/**
 * The field's next value. Typing stops at the code length of the instance: one more digit
 * typed into a full field is not taken. Several digits at once (a paste, autofill) keep their
 * extra digits, so the field says "too long" instead of quietly cutting them into another code.
 */
export function nextCodeInput(
  previous: string,
  value: string,
  channelDigits: number = PAIR_CHANNEL_DIGITS,
): string {
  const next = formatCodeInput(value, channelDigits);
  const digits = (s: string) => s.replace(/\D/g, "");
  const [was, now] = [digits(previous), digits(next)];
  // One digit typed into what was there, wherever the cursor stood. Replacing the whole field
  // with a longer code (a paste over it) is not that.
  const typedOne =
    now.length === was.length + 1 &&
    [...now].some((_, i) => now.slice(0, i) + now.slice(i + 1) === was);
  return typedOne && now.length > pairCodeDigits(channelDigits) ? previous : next;
}
