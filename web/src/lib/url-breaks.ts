// Where a URL may wrap: after a slash (never inside "//"), and before a dot or a query mark
export function urlParts(url: string): string[] {
  return url.split(/(?<=\/)(?!\/)|(?=[.?&#=])/).filter((part) => part !== "");
}
