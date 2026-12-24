import { useEffect, useState } from "react";
import { getFunctions, httpsCallable } from "firebase/functions";
import { firebaseApp } from "../lib/firebase";
import { Button } from "./ui";

const functions = getFunctions(firebaseApp);

type Connector = { id: string; name: string; lastUsedAt: number };

const list = httpsCallable<void, { connectors: Connector[] }>(functions, "listConnectors");
const revoke = httpsCallable<{ id: string }, { ok: boolean }>(functions, "revokeConnector");

/** Apps connected through MCP, with a way to disconnect each one. */
export function ConnectedApps() {
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    list()
      .then(({ data }) => setConnectors(data.connectors))
      .catch(() => setError("Couldn't load connected apps."));
  }, []);

  async function disconnect(id: string) {
    setError(null);
    try {
      await revoke({ id });
      setConnectors((current) => current.filter((c) => c.id !== id));
    } catch {
      setError("Couldn't disconnect. Try again.");
    }
  }

  // Stay out of the way until something is connected.
  if (connectors.length === 0 && !error) return null;

  return (
    <section>
      <h2
        style={{
          fontFamily: "var(--font-sans)",
          fontWeight: 600,
          fontSize: "var(--text-xs)",
          textTransform: "uppercase",
          letterSpacing: "var(--tracking-caps)",
          color: "var(--ink-500)",
          margin: "0 0 var(--space-3)",
        }}
      >
        Connected apps
      </h2>
      {error && (
        <p role="alert" style={{ color: "var(--tomato-700)", fontSize: "var(--text-sm)" }}>
          {error}
        </p>
      )}
      <ul
        style={{
          listStyle: "none",
          padding: 0,
          margin: 0,
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-2)",
        }}
      >
        {connectors.map((c) => (
          <li
            key={c.id}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "var(--space-3)",
              background: "var(--bg-card)",
              border: "1px solid var(--border-faint)",
              borderRadius: "var(--radius-md)",
              padding: "var(--space-2) var(--space-3)",
            }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontWeight: 600,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {c.name}
              </div>
              <div style={{ fontSize: "var(--text-xs)", color: "var(--ink-500)" }}>
                Last signed in {new Date(c.lastUsedAt).toLocaleDateString()}
              </div>
            </div>
            <Button variant="ghost" size="sm" onClick={() => void disconnect(c.id)}>
              Disconnect
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
