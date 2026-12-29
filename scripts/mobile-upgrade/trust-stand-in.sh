#!/usr/bin/env bash
# Lets the emulator reach the stand-in sign-in services on this runner under
# the names compiled into the app, with a certificate made for this run.
set -euo pipefail

work="${RUNNER_TEMP:?}/mobile-upgrade"
# The names in the reviewed public settings, plus the security check's.
mapfile -t hosts < <(node -e '
  const { publicConfig, optionalPublicConfig } = require("./apps/mobile-react-native/distribution/identity.json").flavors.production;
  const urls = Object.values({ ...publicConfig, ...optionalPublicConfig }).filter((value) => value.startsWith("https://"));
  console.log([...new Set([...urls.map((url) => new URL(url).hostname), "challenges.cloudflare.com"])].join("\n"));
')
[ "${#hosts[@]}" -ge 4 ]
umask 077
mkdir -p "$work"

openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj '/CN=Mobile upgrade test' \
  -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign' \
  -keyout "$work/authority.key" -out "$work/authority.pem" 2> /dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=${hosts[0]}" \
  -keyout "$work/stand-in.key" -out "$work/stand-in.csr" 2> /dev/null
printf 'subjectAltName=%s\nextendedKeyUsage=serverAuth\n' \
  "$(printf 'DNS:%s,' "${hosts[@]}" | sed 's/,$//')" > "$work/stand-in.ext"
openssl x509 -req -in "$work/stand-in.csr" -CA "$work/authority.pem" -CAkey "$work/authority.key" \
  -CAcreateserial -days 2 -extfile "$work/stand-in.ext" -out "$work/stand-in.pem" 2> /dev/null
rm "$work/authority.key"

name="$(openssl x509 -in "$work/authority.pem" -noout -subject_hash_old).0"
{ echo '127.0.0.1 localhost'; printf '10.0.2.2 %s\n' "${hosts[@]}"; } > "$work/hosts"
adb push "$work/authority.pem" "/data/local/tmp/$name" > /dev/null
adb push "$work/hosts" /data/local/tmp/hosts > /dev/null
# The system partition stays as it is; both files are mounted over it for
# every process.
cat > "$work/trust.sh" <<'DEVICE'
set -e
work=/data/local/tmp/authorities
system=/system/etc/security/cacerts
mkdir -p "$work"
cp "$system"/* "$work/"
mv /data/local/tmp/"$1" "$work/"
mount -t tmpfs tmpfs "$system"
cp "$work"/* "$system/"
chown root:root "$system"/* /data/local/tmp/hosts
chmod 755 "$system"
chmod 644 "$system"/* /data/local/tmp/hosts
chcon u:object_r:system_security_cacerts_file:s0 "$system" "$system"/*
chcon u:object_r:system_file:s0 /data/local/tmp/hosts
mount -o bind /data/local/tmp/hosts /system/etc/hosts
grep -q challenges.cloudflare.com /system/etc/hosts
DEVICE
adb push "$work/trust.sh" /data/local/tmp/trust.sh > /dev/null
adb shell "nsenter -t 1 -m sh /data/local/tmp/trust.sh $name"

# The stand-in listens on the port that https uses.
sudo sysctl -q -w net.ipv4.ip_unprivileged_port_start=443
