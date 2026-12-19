import type { FastifyInstance } from 'fastify';
import type { AccountDeletionRepository } from '@digital-autograph/db';
import { z } from 'zod';
import {
  authenticatedSession,
  clearSessionCookie,
  requireAuthenticatedUser,
  type AuthHttpConfig,
} from './auth/http';

export function registerAccountDeletion(
  app: FastifyInstance,
  repository: AccountDeletionRepository,
  auth: AuthHttpConfig,
) {
  app.post(
    '/me/deletion',
    { preHandler: requireAuthenticatedUser, bodyLimit: 256 },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (
        !z.strictObject({ confirmed: z.literal(true) }).safeParse(request.body)
          .success
      )
        return reply
          .code(400)
          .send({ error: { code: 'DELETION_CONFIRMATION_REQUIRED' } });
      const receipt = await repository.request(
        authenticatedSession(request).user.id,
      );
      clearSessionCookie(reply, auth);
      return reply.code(202).send({ status: 'deletion_requested', ...receipt });
    },
  );
}
