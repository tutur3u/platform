# shellcheck shell=bash
# The reviewed public settings of the React Native store app. Source it from
# apps/mobile-react-native.
setting() { jq -er ".flavors.production.$1" distribution/identity.json; }

MOBILE_BUILD_NAME=0.27.900
NEXT_PUBLIC_SUPABASE_URL="$(setting publicConfig.supabaseUrl)"
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$(setting publicConfig.supabasePublishableKey)"
API_BASE_URL="$(setting publicConfig.apiBaseUrl)"
TURNSTILE_SITE_KEY="$(setting publicConfig.turnstileSiteKey)"
TURNSTILE_BASE_URL="$(setting publicConfig.turnstileBaseUrl)"
TASKS_BASE_URL="$(setting optionalPublicConfig.tasksBaseUrl)"
export MOBILE_BUILD_NAME NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
export API_BASE_URL TURNSTILE_SITE_KEY TURNSTILE_BASE_URL TASKS_BASE_URL
