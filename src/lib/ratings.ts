import type { Bucket } from './ranking/engine.ts';

/** How a person can choose to see ratings. */
export const RATING_DISPLAYS = ['score', 'mood'] as const;
export type RatingDisplay = (typeof RATING_DISPLAYS)[number];

export const MOODS: Record<Bucket, string> = {
	liked: 'Positive',
	fine: 'Neutral',
	disliked: 'Negative'
};
