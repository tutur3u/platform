// The release tools that were read for the weekly Stable. rule.json on main names
// them too, but whoever lands a change of the tools can land a new name with it. This
// copy is part of the gateway, so changing it needs a deploy after the reading.
import { need } from '../desktop-nightly-gateway/requests.mjs';
import { toolsCheck } from '../desktop-nightly-gateway/tools.mjs';

/** Without it nothing is recorded or offered. approve.mjs of Nightly prints it. */
export const APPROVED = null;

const RULE = 'scripts/desktop-stable/weekly/rule.json';

/** `tools` is the checksum of all of them, as the signing run itself compares it. */
export const stableTools = (approved = APPROVED, how = {}) =>
  toolsCheck(approved, {
    ...how,
    async assertRule(read) {
      const { tools } = JSON.parse(await read(RULE));
      need(approved.tools && tools === approved.tools, 409, 'other-tools');
    },
  });
