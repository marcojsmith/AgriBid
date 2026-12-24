/**
 * Test-only: counts the documents a query handler reads. The second dot in the
 * file name keeps it out of the Convex deployment.
 */
import type { QueryCtx } from "../_generated/server";

/**
 * Wraps a database reader so every document it hands back is counted.
 *
 * @param target - The reader or query builder
 * @param tally - Where to add the documents
 * @param tally.docs - Documents read so far
 * @returns The counting wrapper
 */
function counting<T extends object>(target: T, tally: { docs: number }): T {
  return new Proxy(target, {
    get(obj, key) {
      const value: unknown = Reflect.get(obj, key, obj);
      if (typeof value !== "function") return value;
      return (...args: unknown[]): unknown => {
        const result: unknown = Reflect.apply(value, obj, args);
        if (key === Symbol.asyncIterator) {
          const iterator = result as AsyncIterator<unknown>;
          return {
            next: async () => {
              const step = await iterator.next();
              if (!step.done) tally.docs++;
              return step;
            },
            return: async () =>
              (await iterator.return?.()) ?? { done: true, value: undefined },
          };
        }
        if (key === "query" || key === "withIndex" || key === "order") {
          return counting(result as object, tally);
        }
        return (result as Promise<unknown>).then((found) => {
          if (Array.isArray(found)) tally.docs += found.length;
          else if (found) tally.docs++;
          return found;
        });
      };
    },
  });
}

/**
 * Counts the documents one handler reads.
 *
 * @param t - The test backend
 * @param t.run - Runs a function against the database
 * @param run - Calls the handler
 * @returns The number of documents
 */
export async function docsRead(
  t: { run: (func: (ctx: QueryCtx) => Promise<void>) => Promise<unknown> },
  run: (ctx: QueryCtx) => Promise<unknown>
): Promise<number> {
  const tally = { docs: 0 };
  await t.run(async (ctx) => {
    await run({ ...ctx, db: counting(ctx.db, tally) });
  });
  return tally.docs;
}
