/**
 * Workflows whose ended turn may still be processed by the lifecycle checklist generation. review-lifecycle.ts adds a workflow
 * the moment its turn ends, before any await, and the processing removes it; settleGeneration never closes out such a one.
 * A module of its own so neither side imports the other.
 */
export const turnsInProcessing = new Set<string>();
