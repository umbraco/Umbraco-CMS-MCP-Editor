import { describe, it, expect, jest } from "@jest/globals";
import { applyWorkerBase64MaxKb } from "../config/worker-base64-max-kb.js";

// #475: the hosted Worker loads mcp-dev's collections in-process instead of
// running mcp-dev's own Worker init, so mcp-dev's configureBase64MaxKb never
// runs unless UmbracoMcpAgent.init() calls it itself. This proves that wiring
// without needing a Durable Object or mcp-dev's collections module — the
// configure function is passed in, mirroring worker-dry-run.test.ts.
describe("applyWorkerBase64MaxKb (#475)", () => {
  it("forwards the configured env value", () => {
    const configureCmsBase64MaxKb = jest.fn();
    applyWorkerBase64MaxKb({ UMBRACO_BASE64_MAX_KB: "5120" }, configureCmsBase64MaxKb);
    expect(configureCmsBase64MaxKb).toHaveBeenCalledWith("5120");
  });

  it("forwards undefined when unset", () => {
    const configureCmsBase64MaxKb = jest.fn();
    applyWorkerBase64MaxKb({}, configureCmsBase64MaxKb);
    expect(configureCmsBase64MaxKb).toHaveBeenCalledWith(undefined);
  });
});
