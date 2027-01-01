// workflow_run listeners allowed to run after a release workflow. Each is
// pinned by its own policy, which proves it can never publish.
const {
  assertMobileStoreReleaseTriggerCannotPublish,
} = require('./mobile-store-release-trigger-policy');
const {
  assertReleaseTipKeeperCannotPublish,
} = require('./release-tip-keeper-policy');
const { assertTimerStarterCannotPublish } = require('./timer-starter-policy');

const listenerPolicies = Object.freeze({
  'mobile-store-release-trigger.yaml':
    assertMobileStoreReleaseTriggerCannotPublish,
  'release-tip-keeper.yaml': assertReleaseTipKeeperCannotPublish,
  'timer-starter.yaml': assertTimerStarterCannotPublish,
});

module.exports = { listenerPolicies };
