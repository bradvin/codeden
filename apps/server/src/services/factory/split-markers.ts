/** A generated child's identity on GitHub, independent of its editable title and labels. */
const CHILD_MARKER =
  /^<!-- codeden:split-child parent=[1-9]\d* revision=[a-f0-9-]{36} key=[a-z0-9-]+ -->[\t ]*$/m;

export function splitMarker(parent: number, revision: string, key: string): string {
  return `<!-- codeden:split-child parent=${parent} revision=${revision} key=${key} -->`;
}

export function managedSplitChild(
  body: string | null,
  author: string | null,
  viewer: string | null,
) {
  return Boolean(
    body &&
      CHILD_MARKER.test(body) &&
      author &&
      viewer &&
      author.toLowerCase() === viewer.toLowerCase(),
  );
}

export function matchesSplitChild(body: string | null | undefined, marker: string): boolean {
  return body?.split(/\r?\n/).some((line) => line.trimEnd() === marker) ?? false;
}
