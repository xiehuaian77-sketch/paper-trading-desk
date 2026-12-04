/**
 * There is no live broker. Constructing one throws before any socket, key, or order exists.
 * The paper broker implements {@link Broker}. This function exists so a "live" setting fails closed.
 */
export function createLiveBroker(): never {
  throw new Error(
    "Refusing to construct a live broker. This desk is paper-only and has no path that can submit a real order.",
  );
}
