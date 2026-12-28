#import "Device.h"
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#include <CommonCrypto/CommonDigest.h>
#include <dlfcn.h>
#include <fcntl.h>
#include <libproc.h>
#include <mach/vm_prot.h>
#include <mach-o/getsect.h>
#include <mach-o/loader.h>
#include <sys/proc_info.h>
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

static bool sealed(NSString *path, CFStringRef rule, SecCodeRef running,
                   NSDictionary **fields) {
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
            if (ok && fields) {
                NSDictionary *plist = installed[KEY(kSecCodeInfoPList)];
                ok = [plist isKindOfClass:NSDictionary.class] &&
                     [plist isEqual:active[KEY(kSecCodeInfoPList)]];
                if (ok) *fields = plist;
            }
        }
    }
    RELEASE(live);
    RELEASE(info);
    RELEASE(disk);
    RELEASE(requirement);
    return ok;
}

// Read only the signing subsystem's authenticated plist for this running build.
NSString *signedOwnerField(NSString *key) {
    SecCodeRef main = NULL;
    NSDictionary *fields = nil;
    bool ok = !SecCodeCopySelf(kSecCSDefaultFlags, &main) && main &&
              sealed(NSBundle.mainBundle.bundlePath, RULE(OWNER), main, &fields);
    RELEASE(main);
    id result = ok ? fields[key] : nil;
    return [result isKindOfClass:NSString.class] ? result : nil;
}

static bool sameFile(int fd, const struct stat *before, const char *path) {
    struct stat after = {0}, named = {0};
    return !fstat(fd, &after) && !lstat(path, &named) &&
           after.st_dev == before->st_dev && after.st_ino == before->st_ino &&
           after.st_size == before->st_size &&
           after.st_ctimespec.tv_sec == before->st_ctimespec.tv_sec &&
           after.st_ctimespec.tv_nsec == before->st_ctimespec.tv_nsec &&
           named.st_dev == after.st_dev && named.st_ino == after.st_ino;
}

// The loader's name may be an expired /dev/fd alias. Identify the executable
// mapping by its kernel backing object and compare all of its immutable text
// with the measured thin arm64 file, including the Mach-O load commands.
static bool matchesImage(const struct mach_header_64 *header, const struct stat *file,
                         NSData *bytes) {
    struct proc_regionwithpathinfo region = {0};
    uintptr_t base = (uintptr_t)header;
    if (!base || proc_pidinfo(getpid(), PROC_PIDREGIONPATHINFO, base,
                              &region, sizeof(region)) != sizeof(region)) return false;
    struct vinfo_stat *node = &region.prp_vip.vip_vi.vi_stat;
    struct proc_regioninfo *map = &region.prp_prinfo;
    if (node->vst_dev != (uint32_t)file->st_dev || node->vst_ino != file->st_ino ||
        map->pri_address != base || map->pri_offset ||
        map->pri_protection != (VM_PROT_READ | VM_PROT_EXECUTE) ||
        map->pri_size < sizeof(*header) || header->magic != MH_MAGIC_64 ||
        header->cputype != CPU_TYPE_ARM64 || header->filetype != MH_DYLIB ||
        header->sizeofcmds > map->pri_size - sizeof(*header)) return false;
    unsigned long size = 0;
    uint8_t *text = getsegmentdata(header, SEG_TEXT, &size);
    uintptr_t caller = (uintptr_t)&runningOwner;
    return (uintptr_t)text == base && size <= map->pri_size && size <= bytes.length &&
           size >= sizeof(*header) + header->sizeofcmds &&
           caller >= base && caller - base < size && !memcmp(bytes.bytes, text, size);
}

static bool boundModule(NSString *module, const struct mach_header_64 *header) {
    const char *path = module.fileSystemRepresentation;
    int fd = open(path, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK);
    if (fd < 0) return false;
    @try {
        struct stat st = {0};
        if (fstat(fd, &st) || !S_ISREG(st.st_mode) || st.st_nlink != 1 ||
            st.st_mode & 0022 || st.st_size <= 0 || st.st_size > 32 * 1024 * 1024)
            return false;
        NSMutableData *data = [NSMutableData dataWithLength:(NSUInteger)st.st_size];
        if (!data || pread(fd, data.mutableBytes, data.length, 0) != st.st_size)
            return false;
        uint8_t hash[CC_SHA256_DIGEST_LENGTH];
        CC_SHA256(data.bytes, (CC_LONG)data.length, hash);
        NSMutableString *digest = [NSMutableString stringWithCapacity:64];
        for (size_t i = 0; i < sizeof(hash); ++i) [digest appendFormat:@"%02x", hash[i]];
        return [digest isEqualToString:signedOwnerField(@"TuturuuuDeviceSHA256")] &&
               sealed(module, RULE(OWNER ".device"), NULL, NULL) &&
               matchesImage(header, &st, data) && sameFile(fd, &st, path);
    } @finally {
        close(fd);
    }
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
        !dladdr((void *)&runningOwner, &loaded) || !loaded.dli_fbase) return false;
    return boundModule(module, loaded.dli_fbase);
}
