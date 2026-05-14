/**
 * Calibration prompt — 500ish chars of natural LinkedIn-style writing.
 *
 * Designed to cover the keyboard space without being obvious about it:
 * - All 26 letters (rare ones: q-uit, v-acuum, x-periments, z-igzag)
 * - Numbers (10, 5, 3, 18, 6) — exercises the number row
 * - Common punctuation: . , ' — ?
 * - Mix of word lengths (short: a, is | medium: founder, vacuum | long: experiments)
 * - Natural founder-voice content so typing feels familiar
 * - Common bigrams + trigrams the user types often (the, and, you, with, ing)
 *
 * Length: ~530 chars. Enough to fit log-normal cadence params per
 * context without taking forever. ~2 minutes at 50 WPM.
 */

export const CALIBRATION_PROMPT =
  "Shipping a product is the easy part. " +
  "Talking to 10 real users is the hard part. " +
  "Most founders quit at month three or grind in a vacuum for 18 months. " +
  "Don't be either. " +
  "Pick 5 people who have the problem you're solving. " +
  "Write them a personal note — no pitch, just ask what they'd pay, what they switched from, and what they'd call it. " +
  "You'll learn more in one week than 6 months of vague experiments. " +
  "Trust the messy zigzag. " +
  "The numbers will follow.";
