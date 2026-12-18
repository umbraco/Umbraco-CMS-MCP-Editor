/**
 * Test helper that runs a tool's response through its declared outputSchema —
 * matches what the live MCP transport does at the wire boundary.
 *
 * Tests call `tool.handler(args, extra)` directly, which bypasses the MCP
 * transport's output-schema validation (that only fires when the response is
 * serialised onto the JSON-RPC wire). A handler can return a value that
 * doesn't satisfy its outputSchema, pass every integration test, and still
 * fail with -32602 against a real MCP client. Routing every call through
 * `callTool` closes that gap — one zod parse, no extra round-trip, immediate
 * test failure on shape drift.
 *
 * Usage:
 *
 *   import { callTool } from "../../../../testing/call-tool-with-validation.js";
 *   const result = await callTool(myTool, { id }, extra);
 *
 * `args` and `extra` are typed from the tool's own handler, so a test passing an
 * input the tool doesn't accept fails to compile. For a deliberately invalid
 * input, use `// @ts-expect-error <reason>` on the call.
 *
 * The types only check the test's own code. What matches the live MCP wire is
 * the runtime outputSchema parse below — that's the part that matters most.
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

interface ValidatableTool {
  name: string;
  // `never` parameters accept any handler signature; callers get the real
  // types back through Parameters<T["handler"]>.
  handler: (args: never, extra: never) => unknown;
  outputSchema?: unknown;
}

/**
 * The SDK types a handler's args with every schema key present, optional ones
 * as `T | undefined`. Callers (like the MCP wire) may omit those keys, so make
 * any key that accepts `undefined` optional.
 */
type UndefinedKeys<T> = { [K in keyof T]-?: undefined extends T[K] ? K : never }[keyof T];
export type ToolArgs<T> = T extends object
  ? Omit<T, UndefinedKeys<T>> & Partial<Pick<T, UndefinedKeys<T>>>
  : T;

interface SafeParseSchema {
  safeParse: (value: unknown) =>
    | { success: true }
    | { success: false; error: { issues: Array<{ path: PropertyKey[]; message: string }> } };
}

export async function callTool<T extends ValidatableTool>(
  tool: T,
  args: ToolArgs<Parameters<T["handler"]>[0]>,
  extra: Parameters<T["handler"]>[1],
): Promise<CallToolResult> {
  const result = (await (tool.handler as (a: typeof args, e: typeof extra) => unknown)(args, extra)) as CallToolResult;

  // Skip schema validation for error results — error responses use a different
  // problem-details shape that doesn't satisfy the tool's success-path schema.
  if (result.isError) return result;

  if (tool.outputSchema && result.structuredContent !== undefined) {
    const parsed = (tool.outputSchema as SafeParseSchema).safeParse(result.structuredContent);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((i) => `  ${i.path.map(String).join(".")}: ${i.message}`)
        .join("\n");
      throw new Error(
        `Tool "${tool.name}" returned a response that doesn't satisfy its outputSchema. ` +
          `This would fail at the MCP transport layer with a -32602 error live. Issues:\n${issues}`,
      );
    }
  }

  return result;
}
