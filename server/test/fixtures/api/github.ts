// A stand-in for github.com and api.github.com, behind the real allowlisted client
export const USER_CODE = "WDJB-MJHT";
export const LOGIN = "sam-lee";
const DEVICE_CODE = "3584d83530557fdd1f46af8289938c8ef79f9dc5";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function repoJson(owner: string, name: string) {
  return { name, owner: { login: owner }, private: true, default_branch: "main" };
}

export type FakeGithub = {
  readonly fetch: typeof fetch;
  // Every token the fake ever handed out or accepted, for the never-in-a-body checks
  readonly secrets: string[];
  readonly requests: string[];
  polls: number;
  // What the token poll answers: "pending", "denied" or "grant"
  pollAnswer: "pending" | "denied" | "grant";
  repos: { owner: string; name: string }[];
};

export function fakeGithub(): FakeGithub {
  const issued = new Set<string>();
  const fake: FakeGithub = {
    secrets: [DEVICE_CODE],
    requests: [],
    polls: 0,
    pollAnswer: "grant",
    repos: [{ owner: "harbour-labs", name: "checkout" }],
    fetch: async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      fake.requests.push(`${request.method} ${url.host}${url.pathname}`);
      const auth = request.headers.get("authorization") ?? "";
      const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
      if (url.host === "github.com" && url.pathname === "/login/device/code") {
        return json(200, {
          device_code: DEVICE_CODE,
          user_code: USER_CODE,
          verification_uri: "https://github.com/login/device",
          expires_in: 900,
          interval: 5,
        });
      }
      if (url.host === "github.com" && url.pathname === "/login/oauth/access_token") {
        fake.polls++;
        if (fake.pollAnswer === "pending") return json(200, { error: "authorization_pending" });
        if (fake.pollAnswer === "denied") return json(200, { error: "access_denied" });
        const access = `ghu_${"A".repeat(30)}${fake.polls}`;
        const refresh = `ghr_${"B".repeat(30)}${fake.polls}`;
        issued.add(access);
        fake.secrets.push(access, refresh);
        return json(200, {
          access_token: access,
          refresh_token: refresh,
          expires_in: 28800,
          refresh_token_expires_in: 15897600,
        });
      }
      if (url.host !== "api.github.com") return json(404, { message: "Not Found" });
      // A PAT the test pasted is accepted when it starts like one; a "bad" one is refused
      const known =
        issued.has(token) || (/^(ghp|gho|github_pat)_/.test(token) && !token.includes("bad"));
      if (!known) return json(401, { message: "Bad credentials" });
      const path = url.pathname;
      if (path === "/user") return json(200, { login: LOGIN, id: 7 });
      if (path === "/user/repos")
        return json(
          200,
          fake.repos.map((r) => repoJson(r.owner, r.name)),
        );
      if (path === "/user/installations") {
        const install = {
          id: 4242,
          account: { login: "harbour-labs", type: "Organization" },
          repository_selection: "selected",
          html_url: "https://github.com/organizations/harbour-labs/settings/installations/4242",
        };
        return json(200, { installations: [install] });
      }
      if (path === "/user/installations/4242/repositories") {
        return json(200, { repositories: fake.repos.map((r) => repoJson(r.owner, r.name)) });
      }
      const repo = /^\/repos\/([^/]+)\/([^/]+)$/.exec(path);
      const found = fake.repos.find(
        (r) => r.owner.toLowerCase() === repo?.[1]?.toLowerCase() && r.name === repo?.[2],
      );
      if (found !== undefined) return json(200, repoJson(found.owner, found.name));
      return json(404, { message: "Not Found" });
    },
  };
  return fake;
}
