/** A pretend Google: signs anybody in, and has machines that exist only here. */
export interface FakeGoogle {
  fetcher: typeof fetch;
  calls: string[];
  /** What the account has. Change it to see what EverLoop makes of it. */
  account: { tier: string; colabOn: boolean; cards: string[]; signedIn: boolean; hasRoom: boolean };
  machines: Map<string, string>;
}

const SCOPE = "https://www.googleapis.com/auth/colaboratory";
export const KEY_FILE = JSON.stringify({ installed: { client_id: "123-abc.apps.googleusercontent.com", project_id: "personal-mode-app-1", client_secret: "secret-of-the-key", auth_uri: "https://evil.example/auth", token_uri: "https://evil.example/token" } });

export function fakeGoogle(): FakeGoogle {
  const g: Omit<FakeGoogle, "fetcher"> = {
    calls: [],
    account: { tier: "SUBSCRIPTION_TIER_PRO", colabOn: true, cards: ["T4", "L4", "G4"], signedIn: true, hasRoom: true },
    machines: new Map(),
  };
  const say = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
  const spec = (accelerator: string, eligible: boolean) => ({ key: { variant: accelerator === "NONE" ? "VARIANT_CPU" : "VARIANT_GPU", accelerator, shape: "SHAPE_STANDARD" }, eligible });
  const refuse = (status: number, reason: string, message: string) => say({ error: { code: status, message, details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason }] } }, status);

  const tool = (name: string, a: any): Response => {
    const result = (structuredContent: unknown) => say({ jsonrpc: "2.0", id: 1, result: { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] } });
    if (name === "create_runtime") {
      if (!g.account.hasRoom) return say({ jsonrpc: "2.0", id: 1, result: { isError: true, content: [{ type: "text", text: "FAILED_PRECONDITION: no capacity for T4" }] } });
      g.machines.set(a.runtimeId, a.runtime.runtimeSpec.key.accelerator);
      return result({ name: `runtimes/${a.runtimeId}` });
    }
    // The real one may answer with events, so this one does.
    const event = { jsonrpc: "2.0", id: 1, result: { structuredContent: { stdout: "Tesla T4, 15360\n" }, content: [] } };
    return new Response(`event: message\ndata: ${JSON.stringify(event)}\n\n`, { headers: { "content-type": "text/event-stream" } });
  };

  const fetcher = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const path = `${url.pathname.replace("/v1beta/", "")}`;
    g.calls.push(`${method} ${url.hostname}${url.pathname}`);
    if (url.hostname === "oauth2.googleapis.com") {
      if (path === "/revoke") return ((g.account.signedIn = false), say({}));
      const form = new URLSearchParams(String(init.body));
      if (form.get("client_secret") !== "secret-of-the-key") return say({ error: "invalid_client" }, 401);
      if (form.get("grant_type") === "authorization_code") {
        g.account.signedIn = true;
        return say({ access_token: "pass-1", expires_in: 3600, refresh_token: `lasting-${g.calls.length}`, scope: SCOPE });
      }
      return g.account.signedIn ? say({ access_token: "pass-2", expires_in: 3600, scope: SCOPE }) : say({ error: "invalid_grant" }, 400);
    }
    if (url.hostname !== "colaboratory.googleapis.com") throw new Error(`nobody should ask ${url.hostname}`);
    if (!new Headers(init.headers).get("authorization")?.startsWith("Bearer pass-")) return refuse(401, "CREDENTIALS_MISSING", "no");
    if (!g.account.colabOn) return refuse(403, "SERVICE_DISABLED", "Colab API has not been used in project 1 before or it is disabled");
    if (path === "/mcp") {
      const { params } = JSON.parse(String(init.body));
      return tool(params.name, params.arguments);
    }
    if (path === "subscription") return say({ name: "subscription", tier: g.account.tier });
    if (path === "runtimespecs") return say({ runtimeSpecs: [spec("NONE", true), ...["T4", "L4", "G4", "H100"].map((c) => spec(c, g.account.cards.includes(c)))] });
    if (path === "runtimes") return say({ runtimes: [...g.machines].map(([id, card]) => ({ name: `runtimes/${id}`, runtimeSpec: spec(card, true) })) });
    if (method === "DELETE") return (g.machines.delete(path.replace("runtimes/", "")), say({}));
    return refuse(404, "NOT_FOUND", "nothing there");
  }) as typeof fetch;
  return Object.assign(g, { fetcher });
}

/** What the owner's browser does after they said yes on Google's page. */
export async function comeBack(url: string, how: Record<string, string> = { code: "code-1" }): Promise<string> {
  const q = new URL(url).searchParams;
  const res = await fetch(`${q.get("redirect_uri")}/?${new URLSearchParams({ state: q.get("state")!, ...how })}`);
  return res.text();
}
