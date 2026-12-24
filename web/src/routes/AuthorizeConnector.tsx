import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { getFunctions, httpsCallable } from "firebase/functions";
import { Brand, Button } from "../components/ui";
import { firebaseApp } from "../lib/firebase";
import { useAuth } from "../lib/useAuth";

const approve = httpsCallable<Record<string, string>, { redirectUrl: string }>(
  getFunctions(firebaseApp),
  "approveConnector",
);

/**
 * OAuth consent page for the MCP connector. The server validates every
 * parameter before issuing a code; this page only asks the user.
 */
export function AuthorizeConnector() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const get = (key: string) => params.get(key) ?? "";
  const redirectUri = get("redirect_uri");
  const host = URL.canParse(redirectUri) ? new URL(redirectUri).host : "";
  // Never let another site frame the Allow button.
  const framed = window.top !== window.self;

  async function allow() {
    setBusy(true);
    setError(null);
    try {
      const { data } = await approve({
        clientId: get("client_id"),
        redirectUri,
        codeChallenge: get("code_challenge"),
        codeChallengeMethod: get("code_challenge_method"),
        state: get("state"),
        resource: get("resource"),
      });
      window.location.assign(data.redirectUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't connect.");
      setBusy(false);
    }
  }

  return (
    <div
      style={{
        minHeight: "100dvh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "var(--space-6)",
        background: "var(--bg-page)",
        fontFamily: "var(--font-sans)",
        color: "var(--ink-900)",
      }}
    >
      <main
        style={{
          width: "100%",
          maxWidth: 420,
          background: "var(--bg-card)",
          borderRadius: "var(--radius-xl)",
          boxShadow: "var(--shadow-md)",
          padding: "var(--space-6)",
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-4)",
        }}
      >
        <Brand variant="lockup" />
        <h1
          style={{
            fontFamily: "var(--font-display)",
            fontWeight: 500,
            fontSize: "var(--text-2xl)",
            margin: 0,
          }}
        >
          Connect to your grocery list?
        </h1>
        {framed || !host || get("response_type") !== "code" ? (
          <p style={{ margin: 0, color: "var(--ink-500)" }}>
            This connection request isn't valid. Start again from Claude.
          </p>
        ) : (
          <>
            <p style={{ margin: 0 }}>
              An app at <strong>{host}</strong> is asking to read your household's
              list and to add, edit, check off and remove items on it.
            </p>
            <p style={{ margin: 0, color: "var(--ink-500)", fontSize: "var(--text-sm)" }}>
              Signed in as {user?.email}. Only allow this if you just started
              connecting from Claude.
            </p>
            {error && (
              <p role="alert" style={{ margin: 0, color: "var(--tomato-700)", fontSize: "var(--text-sm)" }}>
                {error}
              </p>
            )}
            <div style={{ display: "flex", gap: "var(--space-3)", justifyContent: "flex-end" }}>
              <Button variant="ghost" onClick={() => window.location.assign("/")}>
                Cancel
              </Button>
              <Button onClick={() => void allow()} disabled={busy}>
                {busy ? "Connecting…" : "Allow"}
              </Button>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
