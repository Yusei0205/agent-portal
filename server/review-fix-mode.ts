/** First line of a fix-mode review's instructions (review.ts reviewFixInstructions). Engines and review-lifecycle.ts detect fix mode by it. */
export const REVIEW_FIX_MARKER = 'Review mode: review and fix.';

/** A fix-mode review carries its own instructions, so an engine must not append its report-only review prompt. */
export function isFixModeReview(goal: unknown): boolean {
  return String(goal ?? '').includes(REVIEW_FIX_MARKER);
}
