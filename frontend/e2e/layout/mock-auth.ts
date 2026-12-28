// A stand-in for Supabase Auth, so the layout check (#110) can open signed-in
// pages without a real account and without any test switch in the app. The
// session cookie holds an HS256 token; for symmetric tokens supabase-js checks
// the user with GET /auth/v1/user, which this server answers.
import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";

/** MOCK_AUTH_PORT moves it, so two sessions can run on one machine. */
export const AUTH_PORT = Number(process.env.MOCK_AUTH_PORT ?? 54329);
export const AUTH_URL = `http://localhost:${AUTH_PORT}`;
const USER = {
  id: "00000000-0000-4000-8000-0000000e2e01",
  aud: "authenticated",
  role: "authenticated",
  email: "layout-check@example.test",
  app_metadata: { provider: "email" },
  user_metadata: {},
  created_at: "2026-11-01T00:00:00Z",
};
/** Someone else, for flows that check users don't see each other's data (#220). */
export const OTHER_USER = { ...USER, id: "00000000-0000-4000-8000-0000000e2e02", email: "layout-check-2@example.test" };
type MockUser = typeof USER;

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

function token(user: MockUser): string {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(
    JSON.stringify({ sub: user.id, aud: "authenticated", role: "authenticated", email: user.email, iat: now, exp: now + 86400, session_id: "e2e" }),
  );
  const sig = createHmac("sha256", "layout-check-only").update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}

function sessionOf(user: MockUser) {
  return {
    access_token: token(user),
    refresh_token: "layout-check-refresh",
    token_type: "bearer",
    expires_in: 86400,
    expires_at: Math.floor(Date.now() / 1000) + 86400,
    user,
  };
}

/** The auth cookie @supabase/ssr reads: sb-<first label of the host>-auth-token. */
export function sessionCookie(user: MockUser = USER): { name: string; value: string } {
  return { name: `sb-${new URL(AUTH_URL).hostname.split(".")[0]}-auth-token`, value: `base64-${b64url(JSON.stringify(sessionOf(user)))}` };
}

let server: Server | undefined;

export async function startMockAuth(): Promise<void> {
  server = createServer((req, res) => {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "*");
    res.setHeader("content-type", "application/json");
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    if (req.url?.startsWith("/auth/v1/user")) {
      // Whoever the bearer token names; the first user when it names nobody.
      const claims = req.headers.authorization?.split(".")[1];
      const other = claims && Buffer.from(claims, "base64url").toString().includes(OTHER_USER.id);
      return res.end(JSON.stringify(other ? OTHER_USER : USER));
    }
    // Any email and password signs in (the iPhone app's tests; the others set the cookie).
    if (req.url?.startsWith("/auth/v1/token")) return res.end(JSON.stringify(sessionOf(USER)));
    res.end("{}");
  });
  await new Promise<void>((resolve) => server!.listen(AUTH_PORT, "127.0.0.1", resolve));
}

export async function stopMockAuth(): Promise<void> {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
}
