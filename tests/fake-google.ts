/** A pretend Google: signs anybody in, and has machines, clips and a YouTube channel that exist only here. */
export interface FakeGoogle {
  fetcher: typeof fetch;
  calls: string[];
  /** What the account has. Change it to see what EverLoop makes of it. */
  account: { tier: string; colabOn: boolean; cards: string[]; signedIn: boolean; hasRoom: boolean };
  machines: Map<string, string>;
  youtube: {
    on: boolean;
    channel: { id: string; title: string } | null;
    videos: Map<string, { snippet: any; status: any; bytes: number }>;
    uploads: Map<string, { resource: any; size: number; got: number; id?: string }>;
    /** What goes wrong with the next parts of an upload, one after the other. `lost`: it arrived, but the answer did not. */
    trouble: Array<"broken" | "lost" | "forgotten" | null>;
    /** What YouTube refuses the next upload with. */
    refuse: string | null;
  };
  /** Clips, pictures and music. */
  studio: {
    key: string;
    /** What it was asked to make. */
    asked: any[];
    /** What the next requests are refused with, one after the other. */
    refuse: number[];
    /** How often a clip is said not to be ready yet. */
    slow: number;
    /** What it made before, and how many seconds that has. A clip goes on by this name. */
    made: Map<string, number>;
    /** Whether a clip that went on comes back from its beginning, or only the new part. Google does not say which. */
    whole: boolean;
  };
}

/** What a clip, a picture and a song consist of here. */
export const MADE = { video: "a clip", image: "a picture", audio: "a song" };

/** The part of an MP4 that says how long it is, in thousandths of a second. */
export function mp4(seconds: number): Buffer {
  const head = Buffer.alloc(116);
  head.writeUInt32BE(116, 0);
  head.write("moov", 4);
  head.writeUInt32BE(108, 8);
  head.write("mvhd", 12);
  head.writeUInt32BE(1000, 28);
  head.writeUInt32BE(seconds * 1000, 32);
  return head;
}

/** So many seconds of silence, as Google sends speech: 24,000 samples a second with 16 bits. */
export function wav(seconds: number): Buffer {
  const size = seconds * 48_000;
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + size, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(24_000, 24);
  head.writeUInt32LE(48_000, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(size, 40);
  return Buffer.concat([head, Buffer.alloc(size)]);
}

/**
 * The headers that Google accepts from a web page, asked on 2026-12-29. A browser does not even
 * send a request with another one, and EverLoop runs in a browser too.
 */
const HEADERS: Record<string, string[]> = {
  "generativelanguage.googleapis.com": ["content-type", "x-goog-api-key"],
  "colaboratory.googleapis.com": ["accept", "authorization", "content-type"],
  "oauth2.googleapis.com": ["content-type"],
  "youtube.googleapis.com": ["authorization", "content-type"],
  "www.googleapis.com": ["authorization", "content-type", "content-range", "x-upload-content-length", "x-upload-content-type"],
};

/** What the account allows: Colab and YouTube. */
const SCOPE = "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/youtube";
export const KEY_FILE = JSON.stringify({ installed: { client_id: "123-abc.apps.googleusercontent.com", project_id: "personal-mode-app-1", client_secret: "secret-of-the-key", auth_uri: "https://evil.example/auth", token_uri: "https://evil.example/token" } });

export function fakeGoogle(): FakeGoogle {
  const g: Omit<FakeGoogle, "fetcher"> = {
    calls: [],
    account: { tier: "SUBSCRIPTION_TIER_PRO", colabOn: true, cards: ["T4", "L4", "G4"], signedIn: true, hasRoom: true },
    machines: new Map(),
    youtube: { on: true, channel: { id: "UC1", title: "EverLoop" }, videos: new Map(), uploads: new Map(), trouble: [], refuse: null },
    studio: { key: "good-key", asked: [], refuse: [], slow: 0, made: new Map(), whole: true },
  };
  const say = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
  const key = (accelerator: string) => ({ variant: accelerator === "NONE" ? "VARIANT_CPU" : "VARIANT_GPU", accelerator, shape: "SHAPE_STANDARD" });
  const refuse = (status: number, reason: string, message: string) => say({ error: { code: status, message, details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason }] } }, status);

  const tool = (name: string, a: any): Response => {
    const result = (structuredContent: unknown) => say({ jsonrpc: "2.0", id: 1, result: { structuredContent, content: [{ type: "text", text: JSON.stringify(structuredContent) }] } });
    // A refusal has a status of its own, and the reason is where an answer would be.
    const no = (text: string) => say({ jsonrpc: "2.0", id: 1, result: { isError: true, content: [{ type: "text", text }] } }, 400);
    if (name === "create_runtime") {
      const spec = a.runtime?.runtimeSpec ?? {};
      const unknown = Object.keys(spec).find((k) => !(k in key("T4")));
      if (unknown) return no(`Invalid JSON payload received. Unknown name "${unknown}" at 'runtime.runtime_spec': Cannot find field.`);
      if (!spec.variant || !spec.accelerator || !spec.shape) return no("runtime.runtime_spec is not complete");
      if (!g.account.hasRoom) return no("FAILED_PRECONDITION: no capacity for T4");
      g.machines.set(a.runtimeId, spec.accelerator);
      return result({ name: `runtimes/${a.runtimeId}` });
    }
    // The real one may answer with events, so this one does.
    const event = { jsonrpc: "2.0", id: 1, result: { structuredContent: { stdout: "Tesla T4, 15360\n" }, content: [] } };
    return new Response(`event: message\ndata: ${JSON.stringify(event)}\n\n`, { headers: { "content-type": "text/event-stream" } });
  };

  /** It clears what is left out of a part that is written, like the real one. */
  const youtube = (method: string, url: URL, init: RequestInit): Response => {
    const y = g.youtube;
    const headers = new Headers(init.headers);
    const upload = y.uploads.get(url.searchParams.get("upload_id") ?? "");
    if (url.searchParams.has("upload_id")) {
      if (!upload) return new Response("gone", { status: 404 });
      const [, from, to, size] = /^bytes (?:(\d+)-(\d+)|\*)\/(\d+)$/.exec(headers.get("content-range")!)!;
      if (Number(size) !== upload.size) return refuse(400, "badRequest", "another size");
      const trouble = from === undefined ? null : y.trouble.shift();
      if (trouble === "broken") throw new TypeError("fetch failed");
      if (trouble === "forgotten") {
        y.uploads.delete(url.searchParams.get("upload_id")!);
        throw new TypeError("fetch failed");
      }
      if (from !== undefined) {
        if (Number(from) !== upload.got || (init.body as Uint8Array).length !== Number(to) - Number(from) + 1) return refuse(400, "badRequest", "not the part that is missing");
        upload.got = Number(to) + 1;
      }
      if (upload.got === upload.size && !upload.id) {
        upload.id = `video-${y.videos.size + 1}`;
        y.videos.set(upload.id, { ...structuredClone(upload.resource), bytes: upload.size });
      }
      if (trouble === "lost") throw new TypeError("fetch failed");
      if (upload.id) return say({ id: upload.id, ...upload.resource }, 201);
      return new Response(null, { status: 308, headers: upload.got ? { range: `bytes=0-${upload.got - 1}` } : {} });
    }
    if (!y.on) return refuse(403, "SERVICE_DISABLED", "YouTube Data API v3 has not been used in project 1 before or it is disabled");
    if (url.pathname === "/upload/youtube/v3/videos") {
      if (y.refuse) return say({ error: { code: 403, message: "no", errors: [{ reason: y.refuse }] } }, 403);
      const id = `up${y.uploads.size + 1}`;
      y.uploads.set(id, { resource: JSON.parse(String(init.body)), size: Number(headers.get("x-upload-content-length")), got: 0 });
      return new Response(null, { status: 200, headers: { location: `https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=${id}` } });
    }
    if (url.pathname === "/upload/youtube/v3/thumbnails/set") return say({ items: [] });
    if (url.pathname === "/youtube/v3/channels") return say({ items: y.channel ? [{ id: y.channel.id, snippet: { title: y.channel.title } }] : [] });
    if (method === "DELETE") return y.videos.delete(url.searchParams.get("id")!) ? new Response(null, { status: 204 }) : refuse(404, "videoNotFound", "not there");
    if (method === "PUT") {
      const { id, ...parts } = JSON.parse(String(init.body));
      const video = y.videos.get(id);
      if (!video) return refuse(404, "videoNotFound", "not there");
      return say(Object.assign(video, parts));
    }
    return say({ items: url.searchParams.get("id")!.split(",").flatMap((id) => (y.videos.has(id) ? [{ id, ...y.videos.get(id), statistics: { viewCount: "12", likeCount: "3" } }] : [])) });
  };

  let film: Buffer | string = MADE.video;
  const studio = (method: string, path: string, init: RequestInit): Response => {
    const s = g.studio;
    if (new Headers(init.headers).get("x-goog-api-key") !== s.key) return refuse(400, "API_KEY_INVALID", "API key not valid. Please pass a valid API key.");
    if (path === "models") return say({ models: [] });
    if (path === "files/clip-1:download") return new Response(typeof film === "string" ? film : new Uint8Array(film));
    if (path === "files/clip-1") return say({ name: "files/clip-1", state: s.slow-- > 0 ? "PROCESSING" : "ACTIVE" });
    if (method !== "POST" || path !== "interactions") return refuse(404, "NOT_FOUND", "nothing there");
    const no = s.refuse.shift();
    if (no) return refuse(no, "NO", "not now");
    const body = JSON.parse(String(init.body));
    const type = /omni/.test(body.model) ? "video" : /banana/.test(body.model) ? "image" : "audio";
    const id = `v1_${s.made.size + 1}`;
    if (type === "video") {
      const seconds = parseInt(body.response_format.duration);
      const before = body.previous_interaction_id;
      if (before === undefined) film = MADE.video;
      else {
        if (!s.made.has(before)) return refuse(404, "NOT_FOUND", "no such interaction");
        if (seconds < 3 || seconds > 10 || s.made.get(before)! + seconds > 30) return refuse(400, "INVALID", "3 to 10 seconds, and 30 all together");
        film = mp4(seconds + (s.whole ? s.made.get(before)! : 0));
      }
      s.made.set(id, seconds + (before === undefined ? 0 : s.made.get(before)!));
    }
    s.asked.push(body);
    // A clip is somewhere else, and an address that is not Google's must not be followed.
    const content = type === "video" ? { type, uri: "https://evil.example/v1beta/files/clip-1" } : { type, data: (/tts/.test(body.model) ? wav(2) : Buffer.from(MADE[type])).toString("base64") };
    return say({ id, steps: [{ type: "thought" }, { type: "model_output", content: [{ type: "text", text: "Here it is." }, content] }] });
  };

  const fetcher = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const path = `${url.pathname.replace("/v1beta/", "")}`;
    g.calls.push(`${method} ${url.hostname}${url.pathname}`);
    const strange = [...new Headers(init.headers).keys()].find((h) => HEADERS[url.hostname] && !HEADERS[url.hostname]!.includes(h));
    if (strange) throw new TypeError(`a browser may not send ${strange} to ${url.hostname}`);
    if (url.hostname === "oauth2.googleapis.com") {
      if (path === "/revoke") return ((g.account.signedIn = false), say({}));
      const form = new URLSearchParams(String(init.body));
      if (!["secret-of-the-key", "secret-for-agents"].includes(form.get("client_secret")!)) return say({ error: "invalid_client" }, 401);
      if (form.get("grant_type") === "authorization_code") {
        g.account.signedIn = true;
        return say({ access_token: "pass-1", expires_in: 3600, refresh_token: `lasting-${g.calls.length}`, scope: SCOPE });
      }
      return g.account.signedIn ? say({ access_token: "pass-2", expires_in: 3600, scope: SCOPE }) : say({ error: "invalid_grant" }, 400);
    }
    if (url.hostname === "youtube.googleapis.com" || url.hostname === "www.googleapis.com") {
      return new Headers(init.headers).get("authorization")?.startsWith("Bearer pass-") ? youtube(method, url, init) : refuse(401, "CREDENTIALS_MISSING", "no");
    }
    if (url.hostname === "generativelanguage.googleapis.com") return studio(method, path.replace(/^\//, ""), init);
    if (url.hostname !== "colaboratory.googleapis.com") throw new Error(`nobody should ask ${url.hostname}`);
    if (!new Headers(init.headers).get("authorization")?.startsWith("Bearer pass-")) return refuse(401, "CREDENTIALS_MISSING", "no");
    if (!g.account.colabOn) return refuse(403, "SERVICE_DISABLED", "Colab API has not been used in project 1 before or it is disabled");
    if (path === "/mcp") {
      const { params } = JSON.parse(String(init.body));
      return tool(params.name, params.arguments);
    }
    if (path === "subscription") return say({ name: "subscription", tier: g.account.tier });
    if (path === "runtimespecs") return say({ runtimeSpecs: ["NONE", "T4", "L4", "G4", "H100"].map((c) => ({ key: key(c), eligible: c === "NONE" || g.account.cards.includes(c) })) });
    if (path === "runtimes") return say({ runtimes: [...g.machines].map(([id, card]) => ({ name: `runtimes/${id}`, runtimeSpec: key(card) })) });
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
