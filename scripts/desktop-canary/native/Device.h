#ifndef PRIVATE_DEVICE_H
#define PRIVATE_DEVICE_H
#include <stdbool.h>
#include <stdint.h>
#include <stddef.h>
#include <string.h>

enum { PairLength = 64 };
enum { DeploymentPublic, AgePublic, DeploymentSecret, AgeSecret, PublicBinding };

static inline void erase(void *bytes, size_t length) {
    volatile uint8_t *out = bytes;
    while (length--) *out++ = 0;
}

bool runningOwner(void);
bool devicePair(bool enroll, uint8_t pair[PairLength]);
intptr_t deviceFormat(int32_t mode, const uint8_t *pair, intptr_t count,
                      uint8_t *output, intptr_t capacity);
#endif
