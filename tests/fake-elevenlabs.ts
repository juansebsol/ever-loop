/** A pretend ElevenLabs, with six voices, credits that can run out, and one key. */
export function fakeElevenLabs() {
  const calls: string[] = [];
  /** What was to be said. */
  const said: any[] = [];
  const o = { credits: true, key: "xi_good_key_123" };
  const voice = (voice_id: string, name: string, category: string, labels: Record<string, string>) => ({ voice_id, name, category, labels, preview_url: `https://recordings.example/${voice_id}.mp3` });
  const fetcher = (async (url: string | URL, init: RequestInit = {}) => {
    const { host, pathname } = new URL(url);
    const headers = new Headers(init.headers);
    if (host === "recordings.example") return headers.has("xi-api-key") ? new Response("", { status: 400 }) : new Response(`recording ${pathname}`, { headers: { "content-type": "audio/mpeg" } });
    if (host !== "api.elevenlabs.io") return new Response("", { status: 404 });
    calls.push(`${init.method ?? "GET"} ${pathname}`);
    const wrong = (status: number, code: string) => Response.json({ detail: { type: "error", code, message: "No." } }, { status });
    if (headers.get("xi-api-key") !== o.key) return wrong(401, "invalid_api_key");
    if (pathname === "/v2/voices") {
      return Response.json({
        voices: [
          voice("mine", "My own", "cloned", {}),
          voice("v1", "Ada - Calm", "premade", { gender: "female", accent: "american" }),
          voice("v2", "Ben - Deep", "premade", { gender: "male", accent: "british" }),
          voice("v3", "Cleo - Bright", "premade", { gender: "female", accent: "irish" }),
          voice("v4", "Dan - Warm", "premade", { gender: "male", accent: "american" }),
          voice("v5", "Eli - Dry", "premade", { gender: "male", accent: "american" }),
        ],
        has_more: false,
      });
    }
    if (pathname === "/v1/user/subscription") return Response.json({ tier: "creator", character_count: 41_000, character_limit: 100_000, next_character_count_reset_unix: 1_798_761_600 });
    if (!o.credits) return wrong(402, "insufficient_credits");
    if (pathname.startsWith("/v1/text-to-speech/")) {
      said.push({ voice: pathname.split("/")[3], ...JSON.parse(String(init.body)) });
      return new Response("mp3");
    }
    if (pathname === "/v1/speech-to-text") return Response.json({ text: " How far are you? ", language_code: "en" });
    return wrong(404, "not_found");
  }) as typeof fetch;
  return Object.assign(o, { calls, said, fetcher });
}
