import { randomBytes, randomUUID } from "node:crypto";
import { GoogleError, json, reach, servicePage, type Net, type Permission } from "../google.ts";
import type { Tier } from "./plans.ts";

/**
 * What EverLoop asks Colab: what the account may use, and its machines.
 * https://colaboratory.googleapis.com/$discovery/rest?version=v1beta
 */

const COLAB = "https://colaboratory.googleapis.com";
/** Where agents use Colab. EverLoop takes the same way to try it out. */
export const COLAB_MCP = `${COLAB}/mcp`;
/** The only thing EverLoop asks for here: no name, no mail, no files. */
export const COLAB_PERMISSION: Permission = {
  scope: "https://www.googleapis.com/auth/colaboratory",
  missing: "Google was not allowed to share Colab. Sign in again, and leave the box for Colab ticked",
  oneClick: "/sign-in/colab",
};

/** Where the owner turns Colab on for their key. */
export const colabPage = (project: string) => servicePage("colaboratory.googleapis.com", project);

/** What a tool says in words. When it refuses something, the reason is only there. */
const wordsOf = (said: any): string => ((said?.result?.content as any[] | undefined) ?? []).map((c) => (c?.type === "text" ? c.text : "")).join(" ").trim();

function problemIn(status: number, said: any): GoogleError {
  const reasons: unknown[] = Array.isArray(said?.error?.details) ? said.error.details.map((d: any) => d?.reason) : [];
  if (reasons.includes("SERVICE_DISABLED")) return new GoogleError("Colab is not turned on for your key yet", "off");
  if (status === 401) return new GoogleError("Google has ended this sign-in. Sign in again", "signed-out");
  return new GoogleError(`Google says: ${String(said?.error?.message ?? (wordsOf(said) || `error ${status}`)).slice(0, 300)}`);
}

async function colab(net: Net, access: string, path: string, method = "GET"): Promise<any> {
  const res = await reach(net, `${COLAB}/v1beta/${path}`, { method, headers: { authorization: `Bearer ${access}` } });
  const said = await json(res);
  if (!res.ok) throw problemIn(res.status, said);
  return said;
}

const TIERS: Record<string, Tier> = { SUBSCRIPTION_TIER_FREE: "free", SUBSCRIPTION_TIER_PRO: "pro", SUBSCRIPTION_TIER_PRO_PLUS: "pro-plus" };

/** The plan as far as Google tells, and the cards this account may use. */
export async function readAccount(net: Net, access: string): Promise<{ tier: Tier | null; cards: string[] }> {
  const [subscription, specs] = [await colab(net, access, "subscription"), await colab(net, access, "runtimespecs")];
  const all = Array.isArray(specs?.runtimeSpecs) ? (specs.runtimeSpecs as any[]) : [];
  const cards = all.filter((s) => s?.eligible === true && s.key?.variant === "VARIANT_GPU" && /^[\w-]{1,20}$/.test(String(s.key?.accelerator))).map((s) => String(s.key.accelerator));
  return { tier: TIERS[String(subscription?.tier)] ?? null, cards: [...new Set(cards)] };
}

/** Machines of agents are called so. Everything else in the account is the owner's, and never touched. */
export const MACHINE_PREFIX = "everloop-";

export interface Machine {
  id: string;
  card: string;
}

/** The machines that agents started and that still exist. */
export async function listMachines(net: Net, access: string): Promise<Machine[]> {
  const said = await colab(net, access, "runtimes");
  return ((said?.runtimes ?? []) as any[])
    .map((r) => ({ id: String(r?.name ?? "").replace(/^runtimes\//, ""), card: String(r?.runtimeSpec?.accelerator ?? "") }))
    .filter((m) => m.id.startsWith(MACHINE_PREFIX) && /^[a-z0-9-]+$/.test(m.id));
}

export async function stopMachine(net: Net, access: string, id: string): Promise<void> {
  if (!id.startsWith(MACHINE_PREFIX) || !/^[a-z0-9-]+$/.test(id)) throw new GoogleError(`${id} was not started by EverLoop`);
  await colab(net, access, `runtimes/${id}?allowMissing=true`, "DELETE");
}

/** Use one of the tools the agents have, in the same way. */
async function tool(net: Net, access: string, name: string, args: Record<string, unknown>): Promise<any> {
  const res = await reach(
    net,
    COLAB_MCP,
    {
      method: "POST",
      headers: { authorization: `Bearer ${access}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    },
    240_000,
  );
  const text = await res.text().catch(() => "");
  // The answer comes at once, or as the last of several events.
  const parts = (res.headers.get("content-type") ?? "").includes("event-stream") ? text.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5)) : [text];
  const said = parts.map((p) => { try { return JSON.parse(p) as any; } catch { return null; } }).findLast((m) => m?.result || m?.error);
  if (!res.ok) throw problemIn(res.status, said);
  const result = said?.result;
  const words = wordsOf(said);
  if (said?.error || !result || result.isError) throw new GoogleError(`Google says: ${String(said?.error?.message ?? (words || "no answer")).slice(0, 300)}`);
  return result.structuredContent ?? JSON.parse(words || "{}");
}

export interface Tried {
  /** The card as it calls itself. */
  card: string;
  memoryGb: number;
  /** From asking for it to its answer. */
  seconds: number;
}

/** Start a small machine, ask its card who it is, and stop it again. `onStart` gets its id first, so that it is never forgotten. */
export async function tryMachine(net: Net, access: string, card: string, onStart: (id: string) => void): Promise<Tried> {
  const id = `${MACHINE_PREFIX}try-${randomBytes(4).toString("hex")}`;
  const from = Date.now();
  onStart(id);
  try {
    await tool(net, access, "create_runtime", { runtimeId: id, requestId: randomUUID(), runtime: { runtimeSpec: { variant: "VARIANT_GPU", accelerator: card, shape: "SHAPE_STANDARD" } } });
    const said = await tool(net, access, "execute_code", {
      session: `runtimes/${id}/sessions/main`,
      executionId: randomUUID(),
      code: 'import subprocess\nprint(subprocess.run(["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], capture_output=True, text=True).stdout)',
    });
    const [, name, mib] = /^\s*(.+?),\s*(\d+)/.exec(String(said?.stdout ?? "")) ?? [];
    if (!name) throw new GoogleError("The machine started, but its graphics card did not answer. Try again");
    return { card: name, memoryGb: Math.round(Number(mib) / 1024), seconds: Math.round((Date.now() - from) / 1000) };
  } finally {
    await stopMachine(net, access, id);
  }
}
