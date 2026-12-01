import type { CefrLevel } from "../types";

export type Route =
  | { name: "catalog" }
  | { name: "book"; slug: string }
  | { name: "reader"; slug: string; level: CefrLevel; chapterId: string };

export function routeToHash(route: Route): string {
  if (route.name === "book") return `#/book/${encodeURIComponent(route.slug)}`;
  if (route.name === "reader") {
    return `#/book/${encodeURIComponent(route.slug)}/${route.level}/${encodeURIComponent(route.chapterId)}`;
  }
  return "#/";
}

export function hashToRoute(hash: string): Route {
  const raw = hash.replace(/^#/, "").replace(/^\//, "");
  const parts = raw.split("/").filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });

  if (parts[0] === "book" && parts[1]) {
    const slug = parts[1];
    const level = parts[2];
    const chapterId = parts[3];
    if (
      (level === "a2" || level === "b2") &&
      chapterId &&
      /^ch-\d+$/i.test(chapterId)
    ) {
      return { name: "reader", slug, level, chapterId };
    }
    return { name: "book", slug };
  }

  return { name: "catalog" };
}

export function routesEqual(a: Route, b: Route): boolean {
  if (a.name !== b.name) return false;
  if (a.name === "catalog") return true;
  if (a.name === "book" && b.name === "book") return a.slug === b.slug;
  if (a.name === "reader" && b.name === "reader") {
    return (
      a.slug === b.slug && a.level === b.level && a.chapterId === b.chapterId
    );
  }
  return false;
}
