import { useSyncExternalStore } from "react";
import { href, parseHash, type Route } from "./nav.ts";

const subscribe = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return parseHash(hash);
}

export function go(route: Route): void {
  window.location.hash = href(route);
}
