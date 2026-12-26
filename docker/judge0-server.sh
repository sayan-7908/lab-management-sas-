#!/bin/bash
# Patched copy of Judge0 CE 1.13.1 /api/scripts/server.
#
# Upstream runs `export | sudo tee /api/environment`, which writes every
# container environment variable (including AUTHN_TOKEN, POSTGRES_PASSWORD, and
# REDIS_PASSWORD) to the container log on startup. This copy keeps the
# /api/environment file for Judge0's isolate integration but suppresses the
# duplicated environment dump from stdout/logs.
#
# Usage: bash /api/scripts/server

source ./scripts/load-config
export | sudo tee /api/environment >/dev/null

for i in $(seq 1 $RESTART_MAX_TRIES); do
    [[ -f tmp/pids/server.pid ]] && rm -f tmp/pids/server.pid

    rails db:create db:migrate db:seed
    rails s -b 0.0.0.0
    [[ $? -eq 0 ]] && break
    sleep 2s
done
