import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  withStandardDecorators,
  createToolResult,
  createToolResultError,
  extractChainedResult,
  detectFileExtensionFromBuffer,
  ToolDefinition,
} from "@umbraco-cms/mcp-server-sdk";
import type { CreateMediaOutput } from "@umbraco-cms/mcp-dev/tool-types";
import { chainCms, extractInnerProblemDetails } from "../../../cms-chain.js";
import { mcpClientManager } from "../../../mcp-client.js";
import { VERIFIED_UPLOAD_SCRATCH_DIR_NAME } from "../../../../config/mcp-servers.js";

const BASE64_MAX_KIB = 10;
const BASE64_MAX_BYTES = BASE64_MAX_KIB * 1024;
/**
 * Cap for a *verified* base64 upload (byteLength and/or sha256 supplied and
 * checked against the decoded bytes). Large enough for the artifact/host
 * file-staging use case (#271) without inviting a model to inline a
 * multi-hundred-MB payload as a request argument.
 */
const BASE64_VERIFIED_MAX_MIB = 5;
const BASE64_VERIFIED_MAX_BYTES = BASE64_VERIFIED_MAX_MIB * 1024 * 1024;

/**
 * Where a verified-but-oversized base64 upload is staged before being handed
 * to the chained CMS tool as a `filePath` source. Must match the directory
 * `config/mcp-servers.ts` allowlists for the chained subprocess via
 * `UMBRACO_ALLOWED_MEDIA_PATHS` — hence the shared constant.
 */
const VERIFIED_UPLOAD_SCRATCH_DIR = join(tmpdir(), VERIFIED_UPLOAD_SCRATCH_DIR_NAME);

/**
 * `mcp-servers.ts` only allowlists this directory for the real stdio
 * subprocess's own (separate) environment, set once at spawn time. When the
 * chained CMS tool instead runs in the same process as this one (the
 * in-process test harness today; potentially an in-process hosted
 * registration later), it reads `process.env` directly — so make sure this
 * one directory is present there too. Additive only: never touches any other
 * directory the deployment has already allowlisted for its own direct use of
 * the chained tool's `filePath` source.
 */
function ensureScratchDirAllowed(): void {
  const existing = (process.env.UMBRACO_ALLOWED_MEDIA_PATHS ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (!existing.includes(VERIFIED_UPLOAD_SCRATCH_DIR)) {
    process.env.UMBRACO_ALLOWED_MEDIA_PATHS = [...existing, VERIFIED_UPLOAD_SCRATCH_DIR].join(",");
  }
}

const fileObjectSchema = z.object({
  download_url: z.string().describe("Temporary URL the host provides to fetch the file bytes"),
  file_id: z.string().describe("Persistent file identifier from the host"),
  mime_type: z.string().optional().describe("MIME type if the host knows it"),
  file_name: z.string().optional().describe("Original file name if the host knows it"),
});

const inputSchema = {
  sourceType: z.enum(["url", "file", "base64"]).describe(
    `Media source type: 'url' for public direct-download URLs (streamed; preferred for everything not already attached to the chat), 'file' for host-injected attachments — the connector populates the 'file' object automatically when the user attached a file or you generated one in this chat, 'base64' for inline payloads — the server rejects base64 above ${BASE64_MAX_KIB} KiB decoded unless byteLength and/or sha256 are also supplied and match, in which case it allows up to ${BASE64_VERIFIED_MAX_MIB} MiB decoded. This stops LLM-truncated or thumbnail-preview base64 from persisting as corrupt files while still letting a host that can supply exact bytes (e.g. a claude.ai artifact page) upload a real file inline.`,
  ),
  name: z.string().describe("The name of the media item"),
  mediaTypeName: z.string().describe("Media type: 'Image', 'Article', 'Audio', 'Video', 'SVG', 'File', or custom media type name"),
  fileUrl: z.string().url().optional().describe("[raw] Public, direct-download URL to fetch the file from (required if sourceType is 'url'). Must be reachable without authentication. Share/viewer links (e.g. drive.google.com/file/d/<id>/view, Dropbox ?dl=0, OneDrive view URLs) must be converted to their direct-download equivalent first — Google Drive: drive.google.com/uc?export=download&id=<id>. Uploads are streamed, so multi-MB files round-trip without timing out."),
  file: fileObjectSchema.optional().describe(
    "[raw] Host-injected file object (required if sourceType is 'file'). ChatGPT's connector populates this automatically when the user attached a file or you generated one in this chat — leave it for the host to fill, do not synthesise it yourself.",
  ),
  fileAsBase64: z.string().optional().describe(
    `Base64-encoded file data (required if sourceType is 'base64'). Without byteLength/sha256: HARD LIMIT of ≤${BASE64_MAX_KIB} KiB decoded — the server rejects anything larger because LLMs reliably truncate big base64 strings or substitute thumbnail previews, both producing corrupt files. With byteLength and/or sha256 supplied and verified against the decoded bytes: allowed up to ${BASE64_VERIFIED_MAX_MIB} MiB decoded instead. Use sourceType='url' or 'file' for everything bigger, or when you can't supply byteLength/sha256 yourself.`,
  ),
  byteLength: z.number().int().positive().optional().describe(
    `Expected decoded byte length of fileAsBase64. Supplying this (with or without sha256) raises the base64 size cap from ${BASE64_MAX_KIB} KiB to ${BASE64_VERIFIED_MAX_MIB} MiB — but the upload is rejected before anything is sent to Umbraco if the decoded payload's length doesn't match exactly. Only set this when you have the exact byte count of the original file (e.g. from a host's file-staging metadata), never a guess.`,
  ),
  sha256: z.string().regex(/^[0-9a-fA-F]{64}$/, "sha256 must be a 64-character hex-encoded SHA-256 digest").optional().describe(
    `Expected SHA-256 digest (64-character hex string) of the decoded fileAsBase64 bytes. Supplying this (with or without byteLength) raises the base64 size cap from ${BASE64_MAX_KIB} KiB to ${BASE64_VERIFIED_MAX_MIB} MiB — but the upload is rejected before anything is sent to Umbraco if the decoded payload hashes to a different digest. Only set this when you have the real digest of the original file, never a guess.`,
  ),
  parentId: z.guid().optional().describe("Parent folder ID (defaults to root)"),
};

const outputSchema = z.object({
  message: z.string(),
  name: z.string(),
  id: z.string(),
});

/** Raised by the chained CMS tool's own base64 route and used verbatim in error text here. */
function byteLengthMismatchError(actual: number, expected: number) {
  return createToolResultError({
    content: [{
      type: "text" as const,
      text: `base64 upload rejected: decoded payload is ${actual.toLocaleString()} bytes, but byteLength said ${expected.toLocaleString()}. The upload was not sent to Umbraco — the base64 may be truncated or substituted. Re-encode the original file and try again.`,
    }],
    isError: true,
  });
}

function sha256MismatchError(actualDigest: string, expectedDigest: string) {
  return createToolResultError({
    content: [{
      type: "text" as const,
      text: `base64 upload rejected: decoded payload hashes to sha256:${actualDigest}, but sha256 said ${expectedDigest.toLowerCase()}. The upload was not sent to Umbraco — the base64 may be truncated or substituted. Re-encode the original file and try again.`,
    }],
    isError: true,
  });
}

/**
 * Hands verified-but-oversized base64 to Umbraco via a temp file instead of
 * inline base64 — the chained CMS tool's own base64 route hard-rejects
 * anything above its base64 KiB cap regardless of what this tool validates,
 * so an fileAsBase64 forward can't be used for a verified upload once it's
 * over that cap. The filePath source is Node stdio only (no filesystem in
 * the hosted Workers runtime); writeFile throwing there is caught and
 * surfaced as a clear error rather than a confusing low-level one.
 */
async function uploadVerifiedBase64(params: {
  decoded: Buffer;
  name: string;
  mediaTypeName: string;
  parentId?: string;
}) {
  const extension = detectFileExtensionFromBuffer(params.decoded);
  const tempFilePath = join(VERIFIED_UPLOAD_SCRATCH_DIR, `${randomUUID()}${extension}`);

  try {
    await mkdir(VERIFIED_UPLOAD_SCRATCH_DIR, { recursive: true });
    await writeFile(tempFilePath, params.decoded);
  } catch (error) {
    return createToolResultError({
      content: [{
        type: "text" as const,
        text: `Could not stage the verified base64 upload as a temporary file: ${error instanceof Error ? error.message : String(error)}. This path requires local filesystem access and isn't available in every deployment (e.g. the hosted Worker) — use sourceType="url" or "file" instead.`,
      }],
      isError: true,
    });
  }

  try {
    ensureScratchDirAllowed();
    const rawResult = await mcpClientManager.callTool("cms", "create-media", {
      sourceType: "filePath",
      name: params.name,
      mediaTypeName: params.mediaTypeName,
      filePath: tempFilePath,
      parentId: params.parentId,
    });
    if (rawResult.isError) {
      return createToolResultError(extractInnerProblemDetails(rawResult as Record<string, unknown>));
    }
    const data = extractChainedResult(rawResult) as CreateMediaOutput;
    return createToolResult(data);
  } catch (error) {
    return createToolResultError({
      type: "Error",
      title: "Chained tool call failed",
      status: 500,
      detail: `Chained CMS tool "create-media" failed: ${error instanceof Error ? error.message : String(error)}`,
    });
  } finally {
    await unlink(tempFilePath).catch(() => {
      // Best-effort cleanup; a leftover temp file isn't worth failing the call over.
    });
  }
}

const tool: ToolDefinition<typeof inputSchema, typeof outputSchema> = {
  name: "upload-media",
  description: `Upload any media file to Umbraco (images, documents, audio, video, SVG, or custom types).

  Pick the sourceType that matches where the file lives:
  - If the file is attached to this chat or you just generated it → sourceType="file" (the host fills in the file reference automatically).
  - If you have a public direct-download URL → sourceType="url".
  - For inline payloads → sourceType="base64": ≤${BASE64_MAX_KIB} KiB decoded by default, or up to ${BASE64_VERIFIED_MAX_MIB} MiB decoded when you also supply byteLength and/or sha256 for the server to verify the decoded bytes against before uploading.

  Media Types:
  - Image: jpg, png, gif, webp, etc. (supports cropping)
  - Article: pdf, docx, doc (documents)
  - Audio: mp3, wav, etc.
  - Video: mp4, webm, etc.
  - SVG: svg files only
  - File: any other file type
  - Custom: any custom media type created in Umbraco

  Use create-media-folder first if you need to organise the upload into a specific folder, then pass that folder's id as parentId.`,
  inputSchema,
  outputSchema,
  slices: ["create"],
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  _meta: { "openai/fileParams": ["file"] },
  handler: async (args) => {
    const { sourceType, fileAsBase64, byteLength, sha256, name, mediaTypeName, parentId } = args;
    const hasVerification = byteLength !== undefined || sha256 !== undefined;

    if (!hasVerification) {
      const result = await chainCms("create-media", args);
      if (!result.ok) return result.errorResult;
      return createToolResult(result.data);
    }

    if (sourceType !== "base64") {
      return createToolResultError({
        content: [{
          type: "text" as const,
          text: "byteLength and sha256 only apply when sourceType is 'base64' — remove them for 'url' or 'file' uploads.",
        }],
        isError: true,
      });
    }
    if (!fileAsBase64) {
      return createToolResultError({
        content: [{ type: "text" as const, text: "fileAsBase64 is required when sourceType is 'base64'." }],
        isError: true,
      });
    }

    let decoded: Buffer;
    try {
      decoded = Buffer.from(fileAsBase64, "base64");
    } catch (error) {
      return createToolResultError({
        content: [{
          type: "text" as const,
          text: `Could not decode fileAsBase64: ${error instanceof Error ? error.message : String(error)}`,
        }],
        isError: true,
      });
    }

    if (byteLength !== undefined && decoded.byteLength !== byteLength) {
      return byteLengthMismatchError(decoded.byteLength, byteLength);
    }

    if (sha256 !== undefined) {
      const actualDigest = createHash("sha256").update(decoded).digest("hex");
      if (actualDigest !== sha256.toLowerCase()) {
        return sha256MismatchError(actualDigest, sha256);
      }
    }

    if (decoded.byteLength > BASE64_VERIFIED_MAX_BYTES) {
      return createToolResultError({
        content: [{
          type: "text" as const,
          text: `base64 upload rejected: decoded payload is ${decoded.byteLength.toLocaleString()} bytes, over the verified cap of ${BASE64_VERIFIED_MAX_MIB} MiB (${BASE64_VERIFIED_MAX_BYTES.toLocaleString()} bytes). Use sourceType="url" or "file" for larger files.`,
        }],
        isError: true,
      });
    }

    // Verified and small enough for the default base64 path — no need for
    // the temp-file route, forward unchanged.
    if (decoded.byteLength <= BASE64_MAX_BYTES) {
      const result = await chainCms("create-media", args);
      if (!result.ok) return result.errorResult;
      return createToolResult(result.data);
    }

    return uploadVerifiedBase64({ decoded, name, mediaTypeName, parentId });
  },
};

export default withStandardDecorators(tool);
