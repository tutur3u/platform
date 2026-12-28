// Included by the signed process module and the isolated synthetic harness.
// No default Keychain lookup, entitlement changes or command execution here.
#import "Device.h"
#import <Foundation/Foundation.h>
#import <Security/Security.h>

#define RELEASE(x) do { if (x) CFRelease(x); } while (0)
#ifdef CANARY_SIGNED_TRIAL
static const char deviceService[] = "org.example.offline.canary.synthetic.v2";
static const char deviceAccount[] = "synthetic-pair";
#else
static const char deviceService[] = "com.tuturuuu.desktop.canary.owner.v2";
static const char deviceAccount[] = "device-pair";
#endif
static const uint8_t version[] = { 'd', 'e', 'v', 'i', 'c', 'e', 0, 2 };

typedef struct {
    uint8_t format[sizeof(version)];
    uint8_t binding[PairLength];
} TuturuuuDeviceMarker;

static bool readerOnly(SecAccessRef access, SecTrustedApplicationRef reader) {
    CFArrayRef entries = NULL;
    CFDataRef expected = NULL;
    bool ok = SecAccessCopyACLList(access, &entries) == errSecSuccess && entries &&
              SecTrustedApplicationCopyData(reader, &expected) == errSecSuccess && expected;
    unsigned decrypt = 0;
    for (CFIndex i = 0; ok && i < CFArrayGetCount(entries); ++i) {
        SecACLRef acl = (SecACLRef)CFArrayGetValueAtIndex(entries, i);
        CFArrayRef actions = SecACLCopyAuthorizations(acl);
        if (!actions) { ok = false; break; }
        CFRange range = CFRangeMake(0, CFArrayGetCount(actions));
        bool grants = CFArrayContainsValue(actions, range, kSecACLAuthorizationDecrypt);
        ok = !CFArrayContainsValue(actions, range, kSecACLAuthorizationAny);
        CFRelease(actions);
        if (!grants || !ok) continue;
        ++decrypt;
        CFArrayRef allowed = NULL;
        CFStringRef label = NULL;
        SecKeychainPromptSelector prompt = 0;
        CFDataRef actual = NULL;
        ok = SecACLCopyContents(acl, &allowed, &label, &prompt) == errSecSuccess &&
             allowed && CFArrayGetCount(allowed) == 1 &&
             !(prompt & kSecKeychainPromptRequirePassphase) &&
             SecTrustedApplicationCopyData(
                 (SecTrustedApplicationRef)CFArrayGetValueAtIndex(allowed, 0),
                 &actual) == errSecSuccess && actual && CFEqual(expected, actual);
        RELEASE(actual);
        RELEASE(allowed);
        RELEASE(label);
    }
    RELEASE(expected);
    RELEASE(entries);
    return ok && decrypt == 1;
}

static bool fieldIs(SecKeychainAttribute field, const void *bytes, size_t length) {
    return field.length == length && field.data && !memcmp(field.data, bytes, length);
}

static OSStatus findDevice(SecKeychainRef login, SecKeychainItemRef *out) {
    if (!login || !out || *out) return errSecParam;
    return SecKeychainFindGenericPassword(login,
        sizeof(deviceService) - 1, deviceService, sizeof(deviceAccount) - 1, deviceAccount,
        NULL, NULL, out);
}

// Keep the actual authorization result separate from metadata and caller
// checks so an isolated test under a different signer can observe OS denial.
static OSStatus readPair(SecKeychainItemRef item, uint8_t pair[PairLength]) {
    Boolean interaction = true;
    if (!item || !pair || SecKeychainGetUserInteractionAllowed(&interaction) || interaction)
        return errSecParam;
    UInt32 length = 0;
    void *bytes = NULL;
    OSStatus status = SecKeychainItemCopyContent(item, NULL, NULL, &length, &bytes);
    if (status) return status;
    if (bytes && length == PairLength) memcpy(pair, bytes, PairLength);
    else status = errSecDecode;
    if (bytes) erase(bytes, length);
    if (SecKeychainItemFreeContent(NULL, bytes)) status = errSecInternalComponent;
    if (status) erase(pair, PairLength);
    return status;
}

// Check the service, schema, ownership and ACL before reading the value.
// An unrecognized or damaged item is a hard refusal, never an enrollment.
static bool verifiedPair(SecKeychainRef login, SecKeychainItemRef item,
                     SecTrustedApplicationRef selfApp, uint8_t pair[PairLength]) {
    SecKeychainRef store = NULL;
    SecAccessRef access = NULL;
    bool valid = !SecKeychainItemCopyKeychain(item, &store) && store &&
        CFEqual(store, login) && !SecKeychainItemCopyAccess(item, &access) &&
        access && readerOnly(access, selfApp);
    RELEASE(store);
    RELEASE(access);
    if (!valid) return false;

    SecKeychainAttribute fields[] = {
        { kSecServiceItemAttr, 0, NULL },
        { kSecAccountItemAttr, 0, NULL },
        { kSecGenericItemAttr, 0, NULL },
    };
    SecKeychainAttributeList attributes = { 3, fields };
    SecItemClass type = 0;
    if (SecKeychainItemCopyContent(item, &type, &attributes, NULL, NULL)) return false;
    TuturuuuDeviceMarker marker = {0};
    valid = type == kSecGenericPasswordItemClass &&
        fieldIs(fields[0], deviceService, sizeof(deviceService) - 1) &&
        fieldIs(fields[1], deviceAccount, sizeof(deviceAccount) - 1) &&
        fields[2].data && fields[2].length == sizeof(marker);
    if (valid) memcpy(&marker, fields[2].data, sizeof(marker));
    if (SecKeychainItemFreeContent(&attributes, NULL) || !valid ||
        memcmp(marker.format, version, sizeof(version))) return false;

    uint8_t publicBytes[PairLength] = {0};
    return readPair(item, pair) == errSecSuccess &&
        deviceFormat(PublicBinding, pair, PairLength, publicBytes, PairLength) == PairLength &&
        !memcmp(publicBytes, marker.binding, PairLength);
}

static bool addPair(SecKeychainRef login, SecTrustedApplicationRef selfApp,
                    SecKeychainItemRef *item) {
    SecAccessRef access = NULL;
    NSArray *trusted = @[ (__bridge id)selfApp ];
    bool valid = !SecAccessCreate(CFSTR("Canary update identity"),
                                  (__bridge CFArrayRef)trusted, &access) &&
                 access && readerOnly(access, selfApp);
    TuturuuuDeviceMarker marker = {0};
    memcpy(marker.format, version, sizeof(version));
    uint8_t material[PairLength] = {0};
    valid = valid && !SecRandomCopyBytes(kSecRandomDefault, PairLength, material) &&
        deviceFormat(PublicBinding, material, PairLength, marker.binding, PairLength) == PairLength;
    if (valid) {
        SecKeychainAttribute fields[] = {
            { kSecServiceItemAttr, sizeof(deviceService) - 1, (void *)deviceService },
            { kSecAccountItemAttr, sizeof(deviceAccount) - 1, (void *)deviceAccount },
            { kSecGenericItemAttr, sizeof(marker), &marker },
        };
        SecKeychainAttributeList attributes = { 3, fields };
        valid = !SecKeychainItemCreateFromContent(kSecGenericPasswordItemClass,
            &attributes, PairLength, material, login, access, item) && *item;
    }
    erase(material, PairLength);
    RELEASE(access);
    return valid;
}

// Both keys live in ONE local file-Keychain item, with its ACL present at
// creation. A later enrollment re-derives the public fields from the same
// item. A duplicate race or uncertain insert never updates or deletes it.
static bool pairInStore(SecKeychainRef login, bool enroll, uint8_t pair[PairLength]) {
    Boolean interaction = true;
    SecKeychainStatus state = 0;
    SecKeychainStatus required = kSecUnlockStateStatus | kSecReadPermStatus;
    if (!login || SecKeychainGetUserInteractionAllowed(&interaction) || interaction ||
        SecKeychainGetStatus(login, &state) || (state & required) != required) return false;
    SecTrustedApplicationRef selfApp = NULL;
    if (SecTrustedApplicationCreateFromPath(NULL, &selfApp) || !selfApp) return false;
    SecKeychainItemRef item = NULL;
    OSStatus status = findDevice(login, &item);
    bool ok = status == errSecSuccess && item;
    if (status == errSecItemNotFound && !item && enroll && (state & kSecWritePermStatus))
        ok = addPair(login, selfApp, &item);
    if (ok) ok = verifiedPair(login, item, selfApp, pair);
    RELEASE(item);
    RELEASE(selfApp);
    if (!ok) erase(pair, PairLength);
    return ok;
}
