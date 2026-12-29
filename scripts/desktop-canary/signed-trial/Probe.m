// The production store is included without its default-keychain selector or
// module entry point. This executable knows only its own synthetic file.
#if !defined(CANARY_SIGNED_TRIAL) || CANARY_SIGNED_TRIAL != 1
#error The signed trial requires the isolated service and account.
#endif
#import "Store.m"
#include <limits.h>
#include <pwd.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/stat.h>
#include <unistd.h>

static const char storePath[] = TRIAL_ROOT "/Library/Keychains/trial.keychain-db";

static bool owned(const char *path, bool directory) {
    struct stat info;
    char resolved[PATH_MAX];
    return realpath(path, resolved) && !strcmp(path, resolved) &&
        !lstat(path, &info) && info.st_uid == getuid() &&
        !(info.st_mode & 0077) &&
        (directory ? S_ISDIR(info.st_mode) :
            S_ISREG(info.st_mode) && info.st_nlink == 1);
}

static bool ready(SecKeychainRef store) {
    Boolean interaction = true;
    SecKeychainStatus state = 0;
    SecKeychainStatus required = kSecUnlockStateStatus | kSecReadPermStatus;
    char actual[PATH_MAX] = {0};
    UInt32 length = sizeof(actual) - 1;
    return store && !SecKeychainGetUserInteractionAllowed(&interaction) && !interaction &&
        !SecKeychainGetPath(store, &length, actual) && !strcmp(actual, storePath) &&
        owned(storePath, false) && !SecKeychainGetStatus(store, &state) &&
        (state & required) == required;
}

// Bind each result to the running image, even after a same-path swap.
static bool reportCode(void) {
    SecCodeRef code = NULL;
    CFDictionaryRef info = NULL;
    bool ok = !SecCodeCopySelf(kSecCSDefaultFlags, &code) && code &&
        !SecCodeCopySigningInformation((SecStaticCodeRef)code,
            kSecCSSigningInformation | kSecCSDynamicInformation, &info) && info;
    if (ok) {
        NSDictionary *fields = (__bridge NSDictionary *)info;
        NSData *hash = fields[(__bridge NSString *)kSecCodeInfoUnique];
        NSNumber *status = fields[(__bridge NSString *)kSecCodeInfoStatus];
        ok = (status.unsignedIntValue & kSecCodeStatusValid) &&
            !(status.unsignedIntValue & kSecCodeStatusDebugged) &&
            [hash isKindOfClass:NSData.class] && hash.length == 20 &&
            fwrite(hash.bytes, 1, hash.length, stdout) == hash.length;
    }
    RELEASE(info);
    RELEASE(code);
    return ok;
}

static int exercise(SecKeychainRef store, uint8_t pair[PairLength], bool enroll) {
    SecKeychainItemRef item = NULL;
    OSStatus status = findDevice(store, &item);
    if (enroll) {
        bool empty = TRIAL_VERSION == 1 && status == errSecItemNotFound && !item;
        RELEASE(item);
        if (!empty || !pairInStore(store, true, pair)) return 21;
    } else {
        if (status != errSecSuccess || !item) {
            RELEASE(item);
            fprintf(stderr, "status %d\n", (int)status);
            return 22;
        }
        // The same reader binary takes this path under either identity.
        // No app-side signer or ACL check precedes the raw OS decision.
        status = readPair(item, pair);
        CFRelease(item);
        if (!ready(store)) return 23;
        if (status == errSecInteractionNotAllowed || status == errSecAuthFailed) {
            return printf("denied %d\n", (int)status) > 0 ? 0 : 24;
        }
        if (status != errSecSuccess) {
            fprintf(stderr, "status %d\n", (int)status);
            return 25;
        }
        uint8_t verified[PairLength] = {0};
        bool matched = pairInStore(store, false, verified) &&
            !memcmp(verified, pair, PairLength);
        erase(verified, PairLength);
        if (!matched) return 26;
    }

    // Report only the two derived public values to the parent pipe.
    uint8_t binding[PairLength] = {0};
    if (!ready(store) ||
        deviceFormat(PublicBinding, pair, PairLength, binding, PairLength) != PairLength ||
        !memcmp(binding, binding + 32, 32)) return 27;
    return fwrite(binding, 1, sizeof(binding), stdout) == sizeof(binding) ? 0 : 28;
}

int main(int argc, char **argv) {
    @autoreleasepool {
        struct passwd *user = getpwuid(getuid());
        if (argc != 1 || !getuid() || geteuid() != getuid() || !user ||
            strcmp(user->pw_name, "runner") || issetugid() ||
            strcmp(argv[0], TRIAL_ROOT "/active/Tuturuuu (Canary).app/Contents/MacOS/Tuturuuu (Canary)") ||
            !owned(TRIAL_ROOT, true) || !owned(storePath, false) ||
            SecKeychainSetUserInteractionAllowed(false) || !reportCode()) return 10;
        SecKeychainRef store = NULL;
        uint8_t pair[PairLength] = {0};
        int request = getchar();
        if ((request != 'E' && request != 'R') || getchar() != EOF) return 12;
        int result = 11;
        if (!SecKeychainOpen(storePath, &store) && ready(store))
            result = exercise(store, pair, request == 'E');
        erase(pair, PairLength);
        RELEASE(store);
        return result;
    }
}
