/**
 * The message groups the browser parts of an app use. A page carries its
 * messages in the HTML, so sending every group makes each page view larger.
 * `groups` comes from the generated list (`clientMessages` in
 * `start-bridge.routes.json`), which `start-bridge-routes check` keeps
 * complete. Server components keep reading the full messages.
 */
export function pickClientMessages<T extends Record<string, unknown>>(
  messages: T,
  groups: readonly string[]
): T {
  return Object.fromEntries(
    groups.flatMap((group) =>
      Object.hasOwn(messages, group) ? [[group, messages[group]]] : []
    )
  ) as T;
}
