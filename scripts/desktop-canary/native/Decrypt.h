#import "Recipient.h"

extern NSString *signedOwnerField(NSString *key);

typedef struct {
    pid_t pid;
    napi_async_work work;
    napi_deferred completion;
    bool success;
} Decryption;

static void waitForRecipient(napi_env env, void *data) {
    Decryption *job = data;
    double deadline = NSProcessInfo.processInfo.systemUptime + 120;
    while (NSProcessInfo.processInfo.systemUptime < deadline) {
        int status;
        pid_t ended = waitpid(job->pid, &status, WNOHANG);
        if (ended == job->pid) {
            job->success = WIFEXITED(status) && WEXITSTATUS(status) == 0;
            return;
        }
        if (ended < 0 && errno != EINTR) return;
        usleep(50000);
    }
    discardRecipient(job->pid);
}

static void finishDecryption(napi_env env, napi_status status, void *data) {
    Decryption *job = data;
    if (status == napi_cancelled) discardRecipient(job->pid);
    napi_value value;
    if (status == napi_ok && job->success) {
        napi_get_undefined(env, &value);
        napi_resolve_deferred(env, job->completion, value);
    } else {
        napi_value message;
        napi_create_string_utf8(env, "Cannot decrypt update", NAPI_AUTO_LENGTH, &message);
        napi_create_error(env, NULL, message, &value);
        napi_reject_deferred(env, job->completion, value);
    }
    napi_delete_async_work(env, job->work);
    free(job);
}

static bool sendIdentity(pid_t pid, int writer, NSString *hash) {
    uint8_t pair[PairLength] = {0}, line[75] = {0};
    bool sent = false;
    @try {
        if (devicePair(false, pair) &&
            deviceFormat(AgeSecret, pair, PairLength, line, 74) == 74 &&
            !memcmp(line, "AGE-SECRET-KEY-1", 16) && matchesRecipient(pid, hash)) {
            line[74] = '\n';
            sent = send(writer, line, sizeof(line), 0) == sizeof(line);
        }
    } @finally {
        erase(pair, sizeof(pair));
        erase(line, sizeof(line));
    }
    return sent;
}

static napi_value decryptDevice(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        napi_value argv[3], label, promise;
        size_t count = 3;
        char paths[2][PATH_MAX];
        if (napi_get_cb_info(env, info, &count, argv, NULL, NULL) != napi_ok ||
            count != 2 || !runningOwner()) return unavailable(env);
        for (int i = 0; i < 2; ++i) {
            size_t length;
            if (napi_get_value_string_utf8(env, argv[i], NULL, 0, &length) != napi_ok ||
                length >= PATH_MAX ||
                napi_get_value_string_utf8(env, argv[i], paths[i], PATH_MAX, NULL) != napi_ok ||
                paths[i][0] != '/' || strlen(paths[i]) != length) return unavailable(env);
        }
        NSString *program = [NSBundle.mainBundle.bundlePath
            stringByAppendingPathComponent:@"Contents/Resources/updates/age"];
        NSString *hash = signedOwnerField(@"TuturuuuAgeCDHash");
        if (!program.fileSystemRepresentation || !hash) return unavailable(env);
        char *const args[] = {(char *)program.fileSystemRepresentation, "-d", "-i",
                              "-", "-o", paths[1], paths[0], NULL};
        Decryption *job = calloc(1, sizeof(*job));
        if (!job) return unavailable(env);
        int writer = -1;
        job->pid = startRecipient(args, hash, &writer);
        bool sent = false;
        @try {
            if (job->pid > 0) sent = sendIdentity(job->pid, writer, hash);
        } @catch (NSException *error) {
            sent = false;
        } @finally {
            if (writer >= 0) close(writer);
        }
        if (sent && !kill(job->pid, SIGCONT) &&
            napi_create_string_utf8(env, "decrypt", NAPI_AUTO_LENGTH, &label) == napi_ok &&
            napi_create_promise(env, &job->completion, &promise) == napi_ok &&
            napi_create_async_work(env, NULL, label, waitForRecipient, finishDecryption,
                                   job, &job->work) == napi_ok &&
            napi_queue_async_work(env, job->work) == napi_ok) return promise;
        discardRecipient(job->pid);
        if (job->work) napi_delete_async_work(env, job->work);
        free(job);
        return unavailable(env);
    }
}
