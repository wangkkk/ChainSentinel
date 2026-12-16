import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";

export function isBearerAuthorized(authorization: string | undefined, expectedToken: string): boolean {
  if (!expectedToken || !authorization?.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(authorization.slice(7));
  const expected = Buffer.from(expectedToken);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function registerApiAuthentication(app: FastifyInstance, expectedToken: string): void {
  app.addHook("onRequest", async (request, reply) => {
    const pathname = request.url.split("?", 1)[0];
    if (pathname === "/health" || !expectedToken) return;

    if (!isBearerAuthorized(request.headers.authorization, expectedToken)) {
      return reply.code(401).send({ error: "unauthorized", message: "A valid Bearer token is required." });
    }
  });
}
