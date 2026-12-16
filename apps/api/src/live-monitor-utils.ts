export function getSafeHead(head: bigint, confirmations: number): bigint {
  if (head < 0n) throw new Error("Block height cannot be negative");
  if (!Number.isSafeInteger(confirmations) || confirmations < 0) {
    throw new Error("Confirmation count must be a non-negative safe integer");
  }
  const depth = BigInt(confirmations);
  return head > depth ? head - depth : 0n;
}

export function getReorgAncestor(cursor: bigint, confirmations: number): bigint {
  return getSafeHead(cursor, confirmations);
}
