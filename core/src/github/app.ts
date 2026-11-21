import { githubAppSlug, githubClientId } from "../api/settings.ts";

export type GithubAppConfig = { readonly clientId: string; readonly slug: string };

export type GithubApp = {
  readonly clientId: string;
  readonly slug: string | null;
  readonly usingOwnApp: boolean;
};

// DESIGN.md §11.4: the project's public app. None is registered yet, so only a PAT works
export const PROJECT_APP: GithubAppConfig | null = null;

export const REVOKE_URL = "https://github.com/settings/apps/authorizations";

export function resolveApp(
  settings: { readonly clientId: string | null; readonly appSlug: string | null },
  project: GithubAppConfig | null = PROJECT_APP,
): GithubApp | null {
  if (settings.clientId !== null) {
    const clientId = githubClientId.safeParse(settings.clientId);
    if (!clientId.success) return null;
    const slug = githubAppSlug.safeParse(settings.appSlug);
    return { clientId: clientId.data, slug: slug.success ? slug.data : null, usingOwnApp: true };
  }
  if (project === null) return null;
  return { clientId: project.clientId, slug: project.slug, usingOwnApp: false };
}

export function installUrl(app: GithubApp | null): string | null {
  if (app === null || app.slug === null || !githubAppSlug.safeParse(app.slug).success) return null;
  return `https://github.com/apps/${app.slug}/installations/new`;
}
