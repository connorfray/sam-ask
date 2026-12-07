/** Small pieces shared by the files that register MCP tools. */
import * as z from "zod";

/** Every tool in this server only reads. Nothing is written anywhere. */
export const READ_ONLY = { readOnlyHint: true, idempotentHint: true, openWorldHint: false } as const;

export const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be written as YYYY-MM-DD");

/** Turn a result object into the reply shape MCP expects. */
export function ok<T extends object>(result: T) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
    structuredContent: result,
  };
}

/** Report a problem the model can read and fix (bad id, missing input, bad date). */
export function fail(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return { content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true as const };
}
