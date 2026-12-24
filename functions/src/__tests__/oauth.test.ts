import { describe, expect, it } from "vitest";
import { decodeClient, isAllowedRedirect, redirectMatches, registerClient } from "../mcp/oauth";

const CLAUDE = "https://claude.ai/api/mcp/auth_callback";

describe("redirect URIs", () => {
  it("accepts only Claude's callback and loopback", () => {
    expect(isAllowedRedirect(CLAUDE)).toBe(true);
    expect(isAllowedRedirect("http://localhost:3118/callback")).toBe(true);
    for (const bad of [
      "https://evil.example/cb",
      "https://claude.ai/api/mcp/auth_callback/x",
      "http://localhost.evil.example/callback",
      "http://localhost@evil.example/callback",
      "javascript:alert(1)",
    ]) {
      expect(isAllowedRedirect(bad), bad).toBe(false);
    }
  });

  it("ignores the port for loopback only", () => {
    expect(redirectMatches("http://localhost/callback", "http://localhost:5000/callback")).toBe(true);
    expect(redirectMatches(CLAUDE, "https://claude.ai:8443/api/mcp/auth_callback")).toBe(false);
  });

  it("re-checks them when decoding a client id", () => {
    const { client_id: id } = registerClient({ client_name: "Claude", redirect_uris: [CLAUDE] });
    expect(decodeClient(id)).toEqual({ name: "Claude", redirectUris: [CLAUDE] });
    const forged = "c_" + Buffer.from(JSON.stringify({ n: "x", r: ["https://evil.example"] }))
      .toString("base64url");
    expect(() => decodeClient(forged)).toThrow("Unknown client.");
  });
});
