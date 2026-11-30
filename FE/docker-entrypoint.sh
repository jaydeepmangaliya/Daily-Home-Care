#!/bin/sh
set -e

if [ -s /etc/nginx/certs/ip.crt ] && [ -s /etc/nginx/certs/ip.key ]; then
  echo "[fe] SSL certificate found — enabling HTTPS on port 443"
  cp /etc/nginx/dhc/nginx-ssl.conf /etc/nginx/conf.d/default.conf
else
  echo "[fe] No SSL certificate yet — running HTTP on port 80 (ACME ready)"
  cp /etc/nginx/dhc/nginx.conf /etc/nginx/conf.d/default.conf
fi

exec nginx -g "daemon off;"
