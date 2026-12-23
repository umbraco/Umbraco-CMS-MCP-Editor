import { describe, it, expect, afterAll, afterEach, beforeAll } from "@jest/globals";
import { createServer, type Server } from "node:http";
import { AddressInfo } from "node:net";
import { createHash } from "node:crypto";
import {
  setupTestEnvironment,
  createMockRequestHandlerExtra,
  getStructuredContent,
  MediaManagementTestHelper,
} from "./setup.js";
import { callTool } from "../../../../testing/call-tool-with-validation.js";
import uploadMediaTool from "../post/upload-media.js";

const UPLOAD_FROM_URL_NAME = "_Test Upload Media From URL";
const UPLOAD_FROM_FILE_NAME = "_Test Upload Media From File";
const UPLOAD_FROM_BASE64_NAME = "_Test Upload Media From Base64";
const UPLOAD_VERIFIED_BASE64_NAME = "_Test Upload Media Verified Base64";
// Minimal 1x1 transparent PNG
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const TINY_PNG_BUFFER = Buffer.from(TINY_PNG_BASE64, "base64");

// Larger than the 10 KiB default base64 cap, small enough for the 5 MiB verified cap.
const LARGE_BUFFER = Buffer.alloc(20 * 1024, 0x42);
const LARGE_BASE64 = LARGE_BUFFER.toString("base64");
const LARGE_BYTE_LENGTH = LARGE_BUFFER.byteLength;
const LARGE_SHA256 = createHash("sha256").update(LARGE_BUFFER).digest("hex");

// Over the 5 MiB verified cap — never actually sent, so size alone is cheap to construct.
const OVERSIZED_BUFFER = Buffer.alloc(5 * 1024 * 1024 + 1024, 0x43);
const OVERSIZED_BASE64 = OVERSIZED_BUFFER.toString("base64");
const OVERSIZED_BYTE_LENGTH = OVERSIZED_BUFFER.byteLength;
const OVERSIZED_SHA256 = createHash("sha256").update(OVERSIZED_BUFFER).digest("hex");

describe("upload-media", () => {
  setupTestEnvironment();

  const extra = createMockRequestHandlerExtra();

  let server: Server;
  let serverUrl: string;

  beforeAll(async () => {
    server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "image/png", "Content-Length": String(TINY_PNG_BUFFER.length) });
      res.end(TINY_PNG_BUFFER);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    serverUrl = `http://127.0.0.1:${port}/tiny.png`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  afterEach(async () => {
    await MediaManagementTestHelper.cleanupByName(UPLOAD_FROM_URL_NAME);
    await MediaManagementTestHelper.cleanupByName(UPLOAD_FROM_FILE_NAME);
    await MediaManagementTestHelper.cleanupByName(UPLOAD_FROM_BASE64_NAME);
    await MediaManagementTestHelper.cleanupByName(UPLOAD_VERIFIED_BASE64_NAME);
  }, 30000);

  it("should upload an image from a remote URL to the root of the media library", async () => {
    const result = await callTool(
      uploadMediaTool,
      { sourceType: "url", fileUrl: serverUrl, name: UPLOAD_FROM_URL_NAME, mediaTypeName: "Image" },
      extra,
    );

    expect(result.isError).toBeFalsy();
    const data = getStructuredContent(result) as { message: string; name: string; id: string };
    expect(data).toBeDefined();
    expect(data.name).toBe(UPLOAD_FROM_URL_NAME);
    expect(data.id).toBeTruthy();
  }, 60000);

  it("should upload a host-injected file (sourceType 'file') from its download_url", async () => {
    // The host (e.g. ChatGPT's connector) injects the file object. Outside the
    // hosted streaming context, create-media fetches file.download_url and
    // uploads it via the temporary-file path — so we serve the bytes locally.
    const result = await callTool(
      uploadMediaTool,
      {
        sourceType: "file",
        file: {
          download_url: serverUrl,
          file_id: "test-file-id",
          mime_type: "image/png",
          file_name: "tiny.png",
        },
        name: UPLOAD_FROM_FILE_NAME,
        mediaTypeName: "Image",
      },
      extra,
    );

    expect(result.isError).toBeFalsy();
    const data = getStructuredContent(result) as { message: string; name: string; id: string };
    expect(data).toBeDefined();
    expect(data.name).toBe(UPLOAD_FROM_FILE_NAME);
    expect(data.id).toBeTruthy();
  }, 60000);

  it("should upload a tiny inline base64 image", async () => {
    const result = await callTool(
      uploadMediaTool,
      {
        sourceType: "base64",
        fileAsBase64: TINY_PNG_BASE64,
        name: UPLOAD_FROM_BASE64_NAME,
        mediaTypeName: "Image",
      },
      extra,
    );

    expect(result.isError).toBeFalsy();
    const data = getStructuredContent(result) as { message: string; name: string; id: string };
    expect(data).toBeDefined();
    expect(data.name).toBe(UPLOAD_FROM_BASE64_NAME);
    expect(data.id).toBeTruthy();
  }, 60000);

  it("should reject a base64 upload over 10 KiB when byteLength/sha256 are not supplied", async () => {
    const result = await callTool(
      uploadMediaTool,
      {
        sourceType: "base64",
        fileAsBase64: LARGE_BASE64,
        name: UPLOAD_VERIFIED_BASE64_NAME,
        mediaTypeName: "File",
      },
      extra,
    );

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain("10,240");
  }, 60000);

  it("should accept a base64 upload over 10 KiB when byteLength and sha256 are verified", async () => {
    const result = await callTool(
      uploadMediaTool,
      {
        sourceType: "base64",
        fileAsBase64: LARGE_BASE64,
        byteLength: LARGE_BYTE_LENGTH,
        sha256: LARGE_SHA256,
        name: UPLOAD_VERIFIED_BASE64_NAME,
        mediaTypeName: "File",
      },
      extra,
    );

    expect(result.isError).toBeFalsy();
    const data = getStructuredContent(result) as { message: string; name: string; id: string };
    expect(data).toBeDefined();
    expect(data.name).toBe(UPLOAD_VERIFIED_BASE64_NAME);
    expect(data.id).toBeTruthy();

    await MediaManagementTestHelper.cleanup(data.id);
  }, 60000);

  it("should reject a verified base64 upload with a mismatched byteLength before sending anything", async () => {
    const result = await callTool(
      uploadMediaTool,
      {
        sourceType: "base64",
        fileAsBase64: LARGE_BASE64,
        byteLength: LARGE_BYTE_LENGTH + 1,
        sha256: LARGE_SHA256,
        name: UPLOAD_VERIFIED_BASE64_NAME,
        mediaTypeName: "File",
      },
      extra,
    );

    expect(result.isError).toBe(true);
    const text = JSON.stringify(result);
    expect(text).toContain("byteLength said");
    expect(text).toContain(LARGE_BYTE_LENGTH.toLocaleString());

    expect(await MediaManagementTestHelper.findMediaByName(UPLOAD_VERIFIED_BASE64_NAME)).toBeUndefined();
  }, 60000);

  it("should reject a verified base64 upload with a mismatched sha256 before sending anything", async () => {
    const wrongDigest = "0".repeat(64);
    const result = await callTool(
      uploadMediaTool,
      {
        sourceType: "base64",
        fileAsBase64: LARGE_BASE64,
        byteLength: LARGE_BYTE_LENGTH,
        sha256: wrongDigest,
        name: UPLOAD_VERIFIED_BASE64_NAME,
        mediaTypeName: "File",
      },
      extra,
    );

    expect(result.isError).toBe(true);
    const text = JSON.stringify(result);
    expect(text).toContain("sha256 said");
    expect(text).toContain(wrongDigest);

    expect(await MediaManagementTestHelper.findMediaByName(UPLOAD_VERIFIED_BASE64_NAME)).toBeUndefined();
  }, 60000);

  it("should reject a verified base64 upload above the 5 MiB verified cap even with correct checks", async () => {
    const result = await callTool(
      uploadMediaTool,
      {
        sourceType: "base64",
        fileAsBase64: OVERSIZED_BASE64,
        byteLength: OVERSIZED_BYTE_LENGTH,
        sha256: OVERSIZED_SHA256,
        name: UPLOAD_VERIFIED_BASE64_NAME,
        mediaTypeName: "File",
      },
      extra,
    );

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain("verified cap");

    expect(await MediaManagementTestHelper.findMediaByName(UPLOAD_VERIFIED_BASE64_NAME)).toBeUndefined();
  }, 60000);
});
