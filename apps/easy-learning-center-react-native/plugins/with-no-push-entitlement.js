const { withEntitlementsPlist } = require('expo/config-plugins');

/**
 * Prebuild adds the iPhone push capability whenever expo-notifications is
 * installed, even when the config leaves its plugin out. A build without
 * alerts must not ask Apple for a capability its profile does not have.
 */
module.exports = (config) =>
  withEntitlementsPlist(config, (mod) => {
    delete mod.modResults['aps-environment'];
    return mod;
  });
