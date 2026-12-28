#ifdef CANARY_SIGNED_TRIAL
#error "The signed synthetic harness must never compile the production login selector"
#endif
#define NAPI_VERSION 8
#include <node_api.h>
#include <limits.h>
#include <pwd.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/stat.h>
#include <unistd.h>
#import "Store.m"

static bool ownerLogin(SecKeychainRef login) {
    char expected[PATH_MAX], canonical[PATH_MAX], actual[PATH_MAX] = {0};
    struct passwd owner = {0}, *found = NULL;
    char scratch[16384];
    if (getpwuid_r(getuid(), &owner, scratch, sizeof(scratch), &found) ||
        !found || !owner.pw_dir) return false;
    int n = snprintf(expected, sizeof(expected), "%s/Library/Keychains/login.keychain-db",
                     owner.pw_dir);
    UInt32 length = sizeof(actual) - 1;
    struct stat s;
    return n > 0 && n < (int)sizeof(expected) &&
           !SecKeychainGetPath(login, &length, actual) &&
           !strcmp(actual, expected) && realpath(actual, canonical) &&
           !strcmp(canonical, expected) && !lstat(actual, &s) &&
           S_ISREG(s.st_mode) && s.st_uid == getuid() && !(s.st_mode & 0022);
}

// File Keychain prompts are controlled at process scope. Run only on the
// main thread, restoring the prior state before any JavaScript can run.
bool devicePair(bool enroll, uint8_t pair[PairLength]) {
    Boolean before = true;
    if (!runningOwner() || SecKeychainGetUserInteractionAllowed(&before)) return false;
    SecKeychainRef login = NULL;
    bool ok = false;
    @try {
        Boolean current = true;
        ok = !SecKeychainSetUserInteractionAllowed(false) &&
             !SecKeychainGetUserInteractionAllowed(&current) && !current &&
             !SecKeychainCopyDefault(&login) && login && ownerLogin(login) &&
             pairInStore(login, enroll, pair);
    } @finally {
        RELEASE(login);
        Boolean restored = !before;
        if (SecKeychainSetUserInteractionAllowed(before) ||
            SecKeychainGetUserInteractionAllowed(&restored) || restored != before)
            ok = false;
    }
    return ok;
}

static napi_value unavailable(napi_env env) {
    napi_throw_error(env, "ERR_DEVICE_UNAVAILABLE", "Device identity unavailable");
    return NULL;
}

static napi_value publicPair(napi_env env, const uint8_t *pair) {
    uint8_t output[128];
    napi_value values[2] = {NULL, NULL};
    for (int mode = DeploymentPublic; mode <= AgePublic; ++mode) {
        intptr_t count = deviceFormat(mode, pair, PairLength, output, sizeof(output));
        if (count != (mode == DeploymentPublic ? 80 : 62) ||
            napi_create_string_utf8(env, (const char *)output, (size_t)count,
                                    &values[mode]) != napi_ok) return NULL;
    }
    napi_value result = NULL;
    napi_property_descriptor fields[] = {
        { .utf8name = "deployKey", .value = values[0], .attributes = napi_enumerable },
        { .utf8name = "recipient", .value = values[1], .attributes = napi_enumerable },
    };
    if (napi_create_object(env, &result) != napi_ok ||
        napi_define_properties(env, result, 2, fields) != napi_ok) return NULL;
    return result;
}

static napi_value secret(napi_env env, const uint8_t *pair, int mode) {
    uint8_t output[4096] = {0};
    napi_value result = NULL;
    @try {
        intptr_t count = deviceFormat(mode, pair, PairLength, output, sizeof(output));
        bool valid = mode == AgeSecret ? count == 74 : (count > 0 && count < 4096);
        if (!valid || napi_create_buffer_copy(env, (size_t)count, output, NULL,
                                               &result) != napi_ok) result = NULL;
    } @finally {
        erase(output, sizeof(output));
    }
    return result;
}

static napi_value invoke(napi_env env, bool enroll, int mode) {
    @autoreleasepool {
        uint8_t pair[PairLength] = {0};
        napi_value result = NULL;
        @try {
            if (devicePair(enroll, pair))
                result = enroll ? publicPair(env, pair) : secret(env, pair, mode);
        } @catch (NSException *exception) {
            result = NULL;
        } @finally {
            erase(pair, PairLength);
        }
        return result ?: unavailable(env);
    }
}

static napi_value enrollDevice(napi_env env, napi_callback_info info) {
    napi_value args[1];
    size_t count = 1;
    if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count)
        return unavailable(env);
    return invoke(env, true, -1);
}

static napi_value readDevice(napi_env env, napi_callback_info info) {
    napi_value args[2];
    size_t count = 2, length = 0;
    char account[16];
    if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count != 1 ||
        napi_get_value_string_utf8(env, args[0], account, sizeof(account), &length) != napi_ok)
        return unavailable(env);
    if (length == 11 && !memcmp(account, "github-read", 11))
        return invoke(env, false, DeploymentSecret);
    return unavailable(env);
}

#import "Decrypt.h"

NAPI_MODULE_INIT() {
    napi_property_descriptor methods[] = {
        { .utf8name = "decrypt", .method = decryptDevice, .attributes = napi_default },
        { .utf8name = "enroll", .method = enrollDevice, .attributes = napi_default },
        { .utf8name = "read", .method = readDevice, .attributes = napi_default },
    };
    if (napi_define_properties(env, exports, sizeof(methods) / sizeof(methods[0]), methods) != napi_ok)
        return unavailable(env);
    return exports;
}
