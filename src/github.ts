/**
 * Read-only check that sessions will be able to clone the results repository,
 * so a missing repository or token shows up in `everloop doctor` instead of
 * when a session is created. Write access cannot be verified without writing.
 */

export interface RepoFinding {
  ok: boolean | "warn";
  message: string;
}

export async function checkResultsRepository(url: string, branch: string, token: string | undefined, tokenEnv: string, fetcher: typeof fetch = fetch): Promise<RepoFinding[]> {
  if (!token) return [{ ok: false, message: `results repository: ${tokenEnv} is not set (run: everloop login)` }];
  const findings: RepoFinding[] = [];
  if (!token.startsWith("github_pat_")) {
    findings.push({ ok: "warn", message: "results repository: the token is not a fine-grained one, so it may reach your other repositories; prefer one limited to this repository" });
  }
  const repo = new URL(url).pathname.replace(/^\//, "").replace(/\.git$/, "");
  const get = (path: string) =>
    fetcher(`https://api.github.com/repos/${repo}${path}`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "everloop" },
      signal: AbortSignal.timeout(10_000),
    });
  try {
    const res = await get("");
    if (res.status === 401) return [...findings, { ok: false, message: "results repository: GitHub rejected the token (expired or mistyped)" }];
    if (!res.ok) return [...findings, { ok: false, message: `results repository: ${repo} not found with this token (GitHub answered ${res.status})` }];
    const info = (await res.json()) as { private?: boolean };
    if (info.private === false) findings.push({ ok: "warn", message: `results repository: ${repo} is public, so everything the team publishes is visible to anyone` });
    const head = await get(`/branches/${encodeURIComponent(branch)}`);
    if (!head.ok) return [...findings, { ok: false, message: `results repository: no branch "${branch}" yet; add a README on GitHub to create it` }];
    findings.push({ ok: true, message: `results repository: ${repo} is reachable (write access is only proven by the first push)` });
  } catch (e) {
    findings.push({ ok: "warn", message: `results repository: could not reach GitHub (${(e as Error).message})` });
  }
  return findings;
}
