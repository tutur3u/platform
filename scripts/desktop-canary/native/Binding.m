#import "Device.h"
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#include <dlfcn.h>
#include <limits.h>
#include <pthread.h>
#include <stdlib.h>
#include <sys/stat.h>
#include <unistd.h>

#define OWNER "com.tuturuuu.desktop.canary"
#define TEAM "8H6TTBD6T8"
#define RULE(name) CFSTR("identifier \"" name "\" and anchor apple generic" \
    " and certificate 1[field.1.2.840.113635.100.6.2.6] exists" \
    " and certificate leaf[field.1.2.840.113635.100.6.1.13] exists" \
    " and certificate leaf[subject.OU] = \"" TEAM "\"")
#define RELEASE(x) do { if (x) CFRelease(x); } while (0)
#define KEY(x) ((__bridge NSString *)(x))

static bool regular(NSString *path) {
    char canonical[PATH_MAX];
    struct stat s;
    const char *file = path.fileSystemRepresentation;
    return file && realpath(file, canonical) && !strcmp(file, canonical) &&
           !lstat(file, &s) && S_ISREG(s.st_mode) && !(s.st_mode & 0022);
}

static bool hardening(NSDictionary *info, bool main) {
    NSNumber *flags = info[KEY(kSecCodeInfoFlags)];
    if (!(flags.unsignedIntValue & kSecCodeSignatureRuntime) ||
        (flags.unsignedIntValue & kSecCodeSignatureAdhoc) ||
        ![info[KEY(kSecCodeInfoTeamIdentifier)] isEqualToString:@TEAM] ||
        !info[KEY(kSecCodeInfoTimestamp)]) return false;
    NSDictionary *grants = info[KEY(kSecCodeInfoEntitlementsDict)];
    if (grants && ![grants isKindOfClass:NSDictionary.class]) return false;
    NSSet *allowed = [NSSet setWithArray:@[
        @"com.apple.security.cs.allow-jit",
        @"com.apple.security.device.audio-input",
        @"com.apple.security.device.camera"
    ]];
    for (NSString *key in grants)
        if (!main || ![allowed containsObject:key] || ![grants[key] isEqual:@YES])
            return false;
    return true;
}

// Keychain trusts the program's designated requirement across updates.
// Reject custom requirements even if this build satisfies our own rule.
static bool designated(SecStaticCodeRef disk, SecRequirementRef expected) {
    SecRequirementRef actual = NULL;
    CFStringRef left = NULL, right = NULL;
    bool ok = !SecCodeCopyDesignatedRequirement(disk, 0, &actual) && actual &&
              !SecRequirementCopyString(actual, 0, &left) && left &&
              !SecRequirementCopyString(expected, 0, &right) && right && CFEqual(left, right);
    RELEASE(left);
    RELEASE(right);
    RELEASE(actual);
    return ok;
}

static bool sealed(NSString *path, CFStringRef rule, SecCodeRef running) {
    SecRequirementRef requirement = NULL;
    SecStaticCodeRef disk = NULL;
    CFDictionaryRef info = NULL, live = NULL;
    NSURL *url = [NSURL fileURLWithPath:path];
    bool ok = !SecRequirementCreateWithString(rule, 0, &requirement) && requirement &&
        !SecStaticCodeCreateWithPath((__bridge CFURLRef)url, 0, &disk) && disk &&
        !SecStaticCodeCheckValidity(disk, kSecCSStrictValidate | kSecCSNoNetworkAccess,
                                    requirement) &&
        designated(disk, requirement) &&
        !SecCodeCopySigningInformation(disk, kSecCSSigningInformation, &info) && info &&
        hardening((__bridge NSDictionary *)info, running != NULL);
    if (ok && running) {
        ok = !SecCodeCheckValidity(running, kSecCSDefaultFlags, requirement) &&
             !SecCodeCopySigningInformation((SecStaticCodeRef)running,
                 kSecCSSigningInformation | kSecCSDynamicInformation, &live) && live;
        if (ok) {
            NSDictionary *installed = (__bridge NSDictionary *)info;
            NSDictionary *active = (__bridge NSDictionary *)live;
            NSNumber *status = active[KEY(kSecCodeInfoStatus)];
            NSURL *exe = active[KEY(kSecCodeInfoMainExecutable)];
            ok = (status.unsignedIntValue & kSecCodeStatusValid) &&
                 !(status.unsignedIntValue & kSecCodeStatusDebugged) &&
                 [exe.path isEqualToString:NSBundle.mainBundle.executablePath] &&
                 [installed[KEY(kSecCodeInfoUnique)] isEqual:active[KEY(kSecCodeInfoUnique)]];
        }
    }
    RELEASE(live);
    RELEASE(info);
    RELEASE(disk);
    RELEASE(requirement);
    return ok;
}

// A loaded helper, worker thread, renamed bundle or switched launch must
// never get as far as asking Keychain. Check both executing and installed code.
bool runningOwner(void) {
    if (!pthread_main_np() || !getuid() || geteuid() != getuid() ||
        getgid() != getegid() || issetugid()) return false;
    NSBundle *app = NSBundle.mainBundle;
    NSString *root = app.bundlePath;
    NSString *binary = [root stringByAppendingPathComponent:@"Contents/MacOS/Tuturuuu (Canary)"];
    NSString *module = [root stringByAppendingPathComponent:@"Contents/Resources/updates/device.node"];
    NSArray *args = NSProcessInfo.processInfo.arguments;
    Dl_info loaded = {0};
    if (![app.bundleIdentifier isEqualToString:@OWNER] ||
        ![root.lastPathComponent isEqualToString:@"Tuturuuu (Canary).app"] ||
        ![app.executablePath isEqualToString:binary] ||
        args.count != 1 || ![args.firstObject isEqualToString:binary] ||
        !regular(binary) || !regular(module) ||
        !dladdr((void *)&runningOwner, &loaded) || !loaded.dli_fname ||
        strcmp(loaded.dli_fname, module.fileSystemRepresentation)) return false;

    SecCodeRef main = NULL;
    bool ok = !SecCodeCopySelf(kSecCSDefaultFlags, &main) && main &&
              sealed(root, RULE(OWNER), main) &&
              sealed(module, RULE(OWNER ".device"), NULL);
    RELEASE(main);
    return ok;
}
