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
if ! iptables -S DAY031_CREDS >/dev/null 2>&1; then
  iptables -N DAY031_CREDS
fi
if ! iptables -C DAY031_CREDS -j REJECT >/dev/null 2>&1; then
  iptables -A DAY031_CREDS -j REJECT
fi
if ! iptables -C DAY031_CREDS -i day031app0 -s "${BACKEND}" -d "${GATEWAY}" -j RETURN >/dev/null 2>&1; then
  iptables -I DAY031_CREDS 1 -i day031app0 -s "${BACKEND}" -d "${GATEWAY}" -j RETURN
fi
if ! iptables -C INPUT -p tcp --dport "${PORT}" -j DAY031_CREDS >/dev/null 2>&1; then
  iptables -I INPUT 1 -p tcp --dport "${PORT}" -j DAY031_CREDS
fi
