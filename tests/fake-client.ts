import { createHash } from "node:crypto";
import { NotFoundError } from "@anthropic-ai/sdk";
import type Anthropic from "@anthropic-ai/sdk";

/**
 * A small in-memory stand-in for the parts of the API EverLoop uses. It
 * records every write, so tests can check what would be sent. It does not
 * validate requests; the SDK types do that at compile time.
 */
export interface FakeSession {
  id: string;
  /** With more in it, as `snapshot()` makes it, a session knows the team it started with. */
  agent: { id: string; version?: number };
  metadata: Record<string, string>;
  status: string;
  created_at: string;
  title: string | null;
  budget: { max_list_cost: { amount: string } } | null;
  usage: { list_cost?: { amount: string }; active_seconds?: number };
  deployment_id: string | null;
}

export function fakeSession(patch: Partial<FakeSession> & { id: string }): FakeSession {
  return {
    agent: { id: "agent_other" },
    metadata: {},
    status: "idle",
    created_at: new Date().toISOString(),
    title: null,
    budget: { max_list_cost: { amount: "1000" } },
    usage: { list_cost: { amount: "100" } },
    deployment_id: null,
    ...patch,
  };
}

async function* each<T>(items: T[]): AsyncGenerator<T> {
  yield* items;
}

export function fakeClient() {
  const calls: Array<{ op: string; params: any }> = [];
  const sessions: FakeSession[] = [];
  const memories = new Map<string, { id: string; path: string; content: string }>();
  const history: any[] = [];
  /** Each entry is what one connection to the event stream delivers. */
  const streams: any[][] = [];
  const files: any[] = [];
  const threads: any[] = [];
  const threadEvents = new Map<string, any[]>();
  /** What the next requests to the Messages API answer: a text, or what goes wrong. */
  const answers: Array<string | Error> = [];
  const versions = new Map<string, number>();
  const agents = new Map<string, any>();
  const archived = new Set<string>();
  const deployments: any[] = [];
  /** The notes of the second store and later ones. All others, also those a test only names, are in `memories`. */
  const stores = new Map<string, typeof memories>();
  const notes = (store: string) => stores.get(store) ?? memories;
  const note = (id: string) => [memories, ...stores.values()].flatMap((m) => [...m.values()]).find((m) => m.id === id)!;
  let made = 0;
  /** An agent and whom it can call as they are now, the way a session keeps them. */
  const snapshot = (id: string): any => {
    const { model, multiagent, ...a } = structuredClone(agents.get(id));
    const team = multiagent?.subagents;
    if (team?.predefined_agents) team.predefined_agents = team.predefined_agents.map((x: any) => snapshot(x.id));
    return { mcp_servers: [], skills: [], ...a, type: "agent", model: { id: model.id, effort: { type: model.effort }, speed: "standard" }, multiagent: multiagent ?? null };
  };
  /** What was uploaded for a skill: its files by their path, with their text. */
  const upload = async (op: string, p: any) => log(op, Object.fromEntries(await Promise.all(p.files.map(async (f: File) => [f.name, await f.text()]))));
  let n = 0;
  const log = (op: string, params: any) => calls.push({ op, params: structuredClone(params) });

  const client = {
    messages: {
      stream: (p: any) => {
        log("messages.stream", p);
        const answer = answers.shift() ?? "Yes.";
        async function* events() {
          if (answer instanceof Error) throw answer;
          yield { type: "message_start" };
          yield { type: "content_block_start", index: 0, content_block: { type: "thinking" } };
          // In small pieces, so that tags are cut anywhere.
          for (let i = 0; i < answer.length; i += 7) yield { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: answer.slice(i, i + 7) } };
        }
        const usage = { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 2000, cache_creation_input_tokens: 4000, cache_creation: { ephemeral_5m_input_tokens: 4000, ephemeral_1h_input_tokens: 0 } };
        return Object.assign(events(), { finalMessage: async () => ({ usage, stop_reason: "end_turn" }), abort() {} });
      },
    },
    files: { upload: async () => ({ id: "file_1" }) },
    skills: {
      create: async (p: any) => {
        await upload("skills.create", p);
        const id = `skill_${++n}`;
        versions.set(id, 1);
        return { id, latest_version_id: `skver_${id}_1` };
      },
      versions: {
        create: async (id: string, p: any) => {
          await upload(`skills.versions.create ${id}`, p);
          if (!versions.has(id)) throw new NotFoundError(404, undefined, "there is no such skill", new Headers());
          versions.set(id, versions.get(id)! + 1);
          return { id: `skver_${id}_${versions.get(id)}`, skill_id: id };
        },
      },
    },
    beta: {
      vaults: {
        create: async (p: any) => (log("vaults.create", p), { id: `vlt_${++n}` }),
        delete: async (id: string) => log(`vaults.delete ${id}`, null),
        credentials: {
          create: async (id: string, p: any) => (log(`vaults.credentials.create ${id}`, p), { id: `vcrd_${++n}` }),
          delete: async (id: string, p: any) => log(`vaults.credentials.delete ${id}`, p),
          update: async (id: string, p: any) => (log(`vaults.credentials.update ${id}`, p), { id }),
          retrieve: async (id: string) => ({ id }),
        },
      },
      environments: {
        create: async (p: any) => (log("environments.create", p), { id: "env_1" }),
        update: async (_id: string, p: any) => (log("environments.update", p), { id: "env_1" }),
      },
      memoryStores: {
        create: async (p: any) => {
          log("memoryStores.create", p);
          const id = `memstore_${++made}`;
          if (made > 1) stores.set(id, new Map());
          return { id };
        },
        memories: {
          list: (store: string, q: any = {}) =>
            each([...notes(store).values()].filter((m) => m.path.startsWith(q.path_prefix ?? "/")).map((m) => ({ type: "memory", id: m.id, path: m.path, content_sha256: createHash("sha256").update(m.content).digest("hex"), content_size_bytes: m.content.length, updated_at: "" }))),
          create: async (store: string, p: any) => void notes(store).set(p.path, { id: `mem_${++n}`, path: p.path, content: p.content }),
          update: async (id: string, p: any) => void (note(id).content = p.content),
          retrieve: async (id: string) => note(id),
          delete: async (id: string, p: any) => {
            log(`memories.delete ${id}`, p);
            const all = notes(p.memory_store_id);
            for (const [path, m] of all) if (m.id === id) all.delete(path);
          },
        },
        /** Two of each: the last one, and the note that it was deleted. */
        memoryVersions: {
          list: (_store: string, q: any) => each([{ id: `${q.memory_id}_deleted`, operation: "deleted" }, { id: `${q.memory_id}_v1`, operation: "created", redacted_at: null }]),
          redact: async (id: string, p: any) => log(`memoryVersions.redact ${id}`, p),
        },
      },
      /** A file can have its `content`. Without it, its text is its id. One with a `scope` belongs to that session, any other to all. */
      files: { upload: async () => ({ id: "file_1" }), list: (q: any = {}) => each(files.filter((x) => !x.scope || x.scope === q.scope_id)), download: async (id: string) => new Response(files.find((x) => x.id === id)?.content ?? id) },
      agents: {
        create: async (p: any) => {
          log("agents.create", p);
          const first = `agent_${p.metadata.everloop_role}`;
          let id = first;
          for (let i = 2; agents.has(id); i++) id = `${first}_${i}`;
          versions.set(id, 1);
          agents.set(id, { ...p, id, version: 1 });
          return { id, version: 1 };
        },
        update: async (id: string, p: any) => {
          log(`agents.update ${id}`, p);
          versions.set(id, versions.get(id)! + 1);
          agents.set(id, { ...agents.get(id), ...p, version: versions.get(id)! });
          return { id, version: versions.get(id)! };
        },
        /** One that a test only names is there, too. */
        retrieve: async (id: string) => ({ id, version: versions.get(id) ?? 1, archived_at: archived.has(id) ? "2026-12-01T00:00:00Z" : null }),
        list: () => each([...agents.values()].filter((a) => !archived.has(a.id))),
        archive: async (id: string) => (log(`agents.archive ${id}`, null), void archived.add(id)),
      },
      deployments: {
        create: async (p: any) => (log("deployments.create", p), { id: "depl_1", schedule: null }),
        update: async (id: string, p: any) => (log("deployments.update", p), { id, schedule: null }),
        pause: async (id: string) => log("deployments.pause", id),
        unpause: async (id: string) => log("deployments.unpause", id),
        list: () => each(deployments),
      },
      sessions: {
        list: (q: any) => (log("sessions.list", q), each(sessions)),
        create: async (p: any) => {
          log("sessions.create", p);
          return { id: "sesn_new" };
        },
        update: async (id: string, p: any) => log(`sessions.update ${id}`, p),
        retrieve: async (id: string) => sessions.find((s) => s.id === id)!,
        threads: {
          list: () => each(threads),
          events: { list: async (id: string) => ({ data: threadEvents.get(id) ?? [], next_page: null }) },
        },
        events: {
          send: async (id: string, p: any) => log(`events.send ${id}`, p),
          list: (_id: string, q: any = {}) => each(q.order === "desc" ? history.toReversed() : [...history]),
          stream: async () => {
            const events = streams.shift() ?? [];
            return Object.assign(
              (async function* () {
                for (const e of events) {
                  history.push(e);
                  yield e;
                }
              })(),
              { controller: { abort() {} } },
            );
          },
        },
      },
    },
  };
  return { client: client as unknown as Anthropic, snapshot, answers, versions, calls, sessions, memories, stores, notes, agents, archived, deployments, history, streams, files, threads, threadEvents, ops: () => calls.map((c) => c.op) };
}
