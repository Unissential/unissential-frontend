#!/usr/bin/env bash
set -Eeuo pipefail

readonly METADATA=169.254.169.254/32
readonly BACKEND=172.29.231.2/32
readonly GATEWAY=172.29.231.1/32
readonly PORT=8185

iptables -S DOCKER-USER >/dev/null
if ! iptables -C DOCKER-USER -d "${METADATA}" -j REJECT >/dev/null 2>&1; then
  iptables -I DOCKER-USER 1 -d "${METADATA}" -j REJECT
fi
if ! iptables -S UNISSENTIAL_DEV_CREDS >/dev/null 2>&1; then
  iptables -N UNISSENTIAL_DEV_CREDS
fi
if ! iptables -C UNISSENTIAL_DEV_CREDS -j REJECT >/dev/null 2>&1; then
  iptables -A UNISSENTIAL_DEV_CREDS -j REJECT
fi
if ! iptables -C UNISSENTIAL_DEV_CREDS -i unissential-dev-app0 -s "${BACKEND}" -d "${GATEWAY}" -j RETURN >/dev/null 2>&1; then
  iptables -I UNISSENTIAL_DEV_CREDS 1 -i unissential-dev-app0 -s "${BACKEND}" -d "${GATEWAY}" -j RETURN
fi
if ! iptables -C INPUT -p tcp --dport "${PORT}" -j UNISSENTIAL_DEV_CREDS >/dev/null 2>&1; then
  iptables -I INPUT 1 -p tcp --dport "${PORT}" -j UNISSENTIAL_DEV_CREDS
fi
