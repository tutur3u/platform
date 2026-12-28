// Compile two harmless programs in a fresh directory. A restored path must
// not turn the wrong live process into the approved recipient.
#import "Recipient.h"
#include <assert.h>
#include <stdio.h>

int main(int argc, char **argv) {
    @autoreleasepool {
        assert(argc == 2);
        NSString *pin = [NSString stringWithUTF8String:argv[1]];
        char *const args[] = {"./program", NULL};
        int writer = -1;
        assert(!symlink("one", "program"));
        pid_t expected = startRecipient(args, pin, &writer);
        assert(expected > 0 && writer >= 0);
        assert(!unlink("program") && !symlink("two", "program"));
        assert(matchesRecipient(expected, pin));
        close(writer);
        discardRecipient(expected);

        writer = -1;
        assert(startRecipient(args, pin, &writer) == -1 && writer == -1);
        assert(access("executed", F_OK) == -1 && errno == ENOENT);
        assert(!unlink("program") && !symlink("one", "program"));
        assert(startRecipient(args, @"invalid", &writer) == -1 && writer == -1);
        assert(access("executed", F_OK) == -1 && errno == ENOENT);
        puts("Suspended recipient checks passed");
    }
}
