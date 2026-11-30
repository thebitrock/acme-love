#!/usr/bin/env bash
# Start (or stop) Pebble + pebble-challtestsrv for the integration tests in __tests__/pebble/.
#
#   scripts/pebble.sh up     start containers, write the Pebble root CA to .pebble/pebble.minica.pem
#   scripts/pebble.sh down   remove containers and network
#
# Host ports can be changed with PEBBLE_PORT (default 14000), PEBBLE_EAB_PORT (14001)
# and CHALLTESTSRV_PORT (8055). Then run:
#   PEBBLE_DIRECTORY=https://localhost:$PEBBLE_PORT/dir npm run test:pebble
set -euo pipefail

PEBBLE_IMAGE=${PEBBLE_IMAGE:-ghcr.io/letsencrypt/pebble:2.10.3}
CTS_IMAGE=${CTS_IMAGE:-ghcr.io/letsencrypt/pebble-challtestsrv:2.10.3}
PEBBLE_PORT=${PEBBLE_PORT:-14000}
PEBBLE_EAB_PORT=${PEBBLE_EAB_PORT:-14001}
CHALLTESTSRV_PORT=${CHALLTESTSRV_PORT:-8055}
NET=acme-love-pebble
PREFIX=acme-love-pebble

down() {
  docker rm -f "$PREFIX" "$PREFIX-eab" "$PREFIX-cts" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}

if [[ "${1:-}" == "down" ]]; then
  down
  exit 0
fi

down
docker network create --subnet 10.30.50.0/24 "$NET" >/dev/null

# challtestsrv answers every DNS name with its own address, so HTTP-01 goes to its port 5002
docker run -d --name "$PREFIX-cts" --network "$NET" --ip 10.30.50.3 \
  -p "$CHALLTESTSRV_PORT:8055" "$CTS_IMAGE" \
  -defaultIPv6 "" -defaultIPv4 10.30.50.3 >/dev/null

# PEBBLE_VA_SLEEPTIME=3: validation takes up to 3 s, so orders stay pending across polls.
# PEBBLE_ALTERNATE_ROOTS=1: one alternate chain per certificate (Link rel="alternate").
# PEBBLE_WFE_NONCEREJECT=1: reject 1% of nonces (default 5%). acme-love tries a request
# 3 times, and 5% made three rejections in a row likely enough to flake the suite.
docker run -d --name "$PREFIX" --network "$NET" --ip 10.30.50.2 \
  -e PEBBLE_VA_SLEEPTIME=3 -e PEBBLE_WFE_NONCEREJECT=1 -e PEBBLE_ALTERNATE_ROOTS=1 \
  -p "$PEBBLE_PORT:14000" "$PEBBLE_IMAGE" \
  -config test/config/pebble-config.json -strict -dnsserver 10.30.50.3:8053 >/dev/null

docker run -d --name "$PREFIX-eab" --network "$NET" --ip 10.30.50.4 \
  -e PEBBLE_VA_NOSLEEP=1 -e PEBBLE_WFE_NONCEREJECT=1 -p "$PEBBLE_EAB_PORT:14000" "$PEBBLE_IMAGE" \
  -config test/config/pebble-config-external-account-bindings.json -strict \
  -dnsserver 10.30.50.3:8053 >/dev/null

mkdir -p .pebble
docker cp "$PREFIX:/test/certs/pebble.minica.pem" .pebble/pebble.minica.pem >/dev/null

for port in "$PEBBLE_PORT" "$PEBBLE_EAB_PORT"; do
  for _ in $(seq 1 30); do
    curl -sk "https://localhost:$port/dir" >/dev/null && break
    sleep 1
  done
done
curl -sk "https://localhost:$PEBBLE_PORT/dir" >/dev/null
echo "Pebble: https://localhost:$PEBBLE_PORT/dir (EAB: $PEBBLE_EAB_PORT), challtestsrv: http://localhost:$CHALLTESTSRV_PORT"
