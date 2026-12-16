import { timingSafeEqual } from "node:crypto";

export function isBearerAuthorized(authorization: string | undefined, expectedToken: string): boolean {
  if (!expectedToken || !authorization?.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(authorization.slice(7));
  const expected = Buffer.from(expectedToken);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
