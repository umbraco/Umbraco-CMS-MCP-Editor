/**
 * Typed access to a tool result's structuredContent.
 *
 * `getStructuredContent` from the SDK returns `unknown`, which pushed tests to
 * `as any`. `getToolOutput(tool, result)` infers the type from the tool's own
 * outputSchema instead, so a test reading a field the tool doesn't declare
 * fails to compile.
 *
 *   const data = getToolOutput(getPageTool, result);
 *   expect(data.name).toBe("Home");
 *
 * Returns the raw structuredContent: it's a type assertion, not a parse. Use
 * `callTool` (call-tool-with-validation.ts) to have the shape checked at
 * runtime as well.
 */
import type { z } from "zod";
import { getStructuredContent } from "@umbraco-cms/mcp-server-sdk/testing";

/** The value type described by a tool's outputSchema (a Zod type or raw shape). */
export type ToolOutputOf<S> = S extends z.ZodType
  ? z.infer<S>
  : S extends z.ZodRawShape
    ? z.infer<z.ZodObject<S>>
    : unknown;

export function getToolOutput<S>(
  _tool: { outputSchema?: S },
  result: Parameters<typeof getStructuredContent>[0],
): ToolOutputOf<S> {
  return getStructuredContent(result) as ToolOutputOf<S>;
}
