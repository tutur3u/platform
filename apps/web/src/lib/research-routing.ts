/**
 * Research routing switch. Off: Web sends no traffic to the Research app,
 * so `research.tuturuuu.com` and `/<locale>/<ws>/research/*` behave as if
 * Research did not exist, and the sidebar shows no Research link. The
 * cutover owner turns it on in the reviewed cutover change, once
 * `tuturuuu.com/research` is served. It is a committed constant, not a
 * request-time flag, so no workspace or header can turn routing on.
 */
export const RESEARCH_ROUTING_ENABLED: boolean = false;
