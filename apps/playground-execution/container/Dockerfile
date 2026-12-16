# Pin the Linux amd64 manifest and the complete Debian package source. CI may
# pass the same digest from a registry mirror.
ARG BASE_IMAGE=docker.io/oven/bun:1.4.4-slim@sha256:13b43f8bb2c63f5d89c56205c4279b85620363296a00ada33ff7ad568f3688e7
FROM ${BASE_IMAGE}

RUN rm -f /etc/apt/sources.list /etc/apt/sources.list.d/debian.sources \
    && printf '%s\n' \
        'deb [check-valid-until=no signed-by=/usr/share/keyrings/debian-archive-keyring.gpg] https://snapshot.debian.org/archive/debian/20261116T000000Z/ trixie main' \
        'deb [check-valid-until=no signed-by=/usr/share/keyrings/debian-archive-keyring.gpg] https://snapshot.debian.org/archive/debian-security/20261116T000000Z/ trixie-security main' \
        > /etc/apt/sources.list \
    && apt-get -o APT::Update::Error-Mode=any update \
    && apt-get install -y --no-install-recommends \
        g++ \
        gcc \
        golang-go \
        libc6-dev \
        mount \
        nodejs \
        openjdk-21-jdk-headless \
        php-cli \
        python3 \
        ruby \
        rustc \
        util-linux \
    && rm -rf /var/lib/apt/lists/*

ENV HOME=/tmp \
    GOCACHE=/tmp/go-build \
    GOMODCACHE=/tmp/go-mod \
    GOPROXY=off \
    GOSUMDB=off \
    GOTOOLCHAIN=local \
    PYTHONDONTWRITEBYTECODE=1

# Compile the standard-library packages programs commonly import into a
# cache each Run overlays at GOCACHE, so a Run links instead of building them.
RUN GOCACHE=/usr/local/lib/playground/go-cache go build \
        bufio bytes container/heap container/list encoding/json errors fmt \
        math math/big math/rand os regexp slices sort strconv strings sync \
        time unicode \
    && find /usr/local/lib/playground/go-cache -type d -exec chown 65534:65534 {} +

# Precompile the header that includes the whole C++ standard library, which
# contest programs start with, using the dialect and warnings of code checks.
# On a hosted quarter CPU, parsing it takes about 9 seconds and loading this 2.
RUN header="$(find /usr/include -path '*/bits/stdc++.h')" \
    && mkdir "$header.gch" \
    && g++ -std=gnu++20 -Wall -x c++-header "$header" -o "$header.gch/check.gch"

COPY --chmod=0444 run.py /usr/local/lib/playground/run.py

WORKDIR /
USER 65534:65534
ENTRYPOINT ["/usr/bin/sleep", "infinity"]
