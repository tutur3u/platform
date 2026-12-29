// The executable is stopped before its first instruction. Bind the kernel's
// guest identity to the pinned CodeDirectory before releasing any input.
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

static bool matchesRecipient(pid_t pid, NSString *hash) {
    if (pid <= 0 || hash.length != 40 ||
        [hash rangeOfCharacterFromSet:
            [NSCharacterSet characterSetWithCharactersInString:@"0123456789abcdef"].invertedSet
        ].location != NSNotFound) return false;
    NSDictionary *attrs = @{(__bridge NSString *)kSecGuestAttributePid: @(pid)};
    SecCodeRef child = NULL;
    SecRequirementRef pin = NULL;
    NSString *rule = [NSString stringWithFormat:@"cdhash H\"%@\"", hash];
    bool ok = !SecRequirementCreateWithString((__bridge CFStringRef)rule, 0, &pin) && pin &&
        !SecCodeCopyGuestWithAttributes(NULL, (__bridge CFDictionaryRef)attrs, 0, &child) &&
        child && !SecCodeCheckValidity(child, kSecCSNoNetworkAccess, pin);
    if (child) CFRelease(child);
    if (pin) CFRelease(pin);
    return ok;
}

static void discardRecipient(pid_t pid) {
    if (pid <= 0) return;
    kill(pid, SIGKILL);
    while (waitpid(pid, NULL, 0) == -1 && errno == EINTR) {}
}

static pid_t startRecipient(char *const args[], NSString *hash, int *writer) {
    int sockets[2];
    if (socketpair(AF_UNIX, SOCK_STREAM, 0, sockets)) return -1;
    pid_t pid = -1;
    posix_spawnattr_t attr;
    posix_spawn_file_actions_t actions;
    int yes = 1;
    bool init = !posix_spawnattr_init(&attr);
    bool ready = init && !posix_spawn_file_actions_init(&actions);
    char *const env[] = { "LC_ALL=C", "PATH=/usr/bin:/bin", NULL };
    bool launched = ready && sockets[0] > 2 && sockets[1] > 2 &&
        !setsockopt(sockets[0], SOL_SOCKET, SO_NOSIGPIPE, &yes, sizeof(yes)) &&
        !posix_spawnattr_setflags(&attr, POSIX_SPAWN_START_SUSPENDED | POSIX_SPAWN_CLOEXEC_DEFAULT) &&
        !posix_spawn_file_actions_adddup2(&actions, sockets[1], STDIN_FILENO) &&
        !posix_spawn_file_actions_addopen(&actions, STDOUT_FILENO, "/dev/null", O_WRONLY, 0) &&
        !posix_spawn_file_actions_addopen(&actions, STDERR_FILENO, "/dev/null", O_WRONLY, 0) &&
        !posix_spawn(&pid, args[0], &actions, &attr, args, env);
    if (ready) posix_spawn_file_actions_destroy(&actions);
    if (init) posix_spawnattr_destroy(&attr);
    close(sockets[1]);
    if (!launched || !matchesRecipient(pid, hash)) {
        close(sockets[0]);
        if (launched) discardRecipient(pid);
        return -1;
    }
    *writer = sockets[0];
    return pid;
}
