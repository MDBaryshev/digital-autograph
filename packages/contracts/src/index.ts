import { z } from 'zod';

export const liveHealthResponse = z.object({ status: z.literal('ok') });
export const readyHealthResponse = z.object({ status: z.literal('ready') });

export * from './wall';
export * from './wall-design';
export * from './account-workspace';
export * from './admin-lookup';
export * from './autograph';
export * from './moderation';
export * from './post-publication-moderation';
export * from './pricing';
export * from './reservation';
export * from './notifications';

export { firstUseStateSchema, type FirstUseState } from './first-use';

export * from './checkout';
export * from './product-analytics';
export * from './payment-status';

export * from './email-auth';
