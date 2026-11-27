#!/bin/sh
# Read-only resource snapshot; run on the VPS with: sh scripts/production/resource-baseline.sh
# No builds, restarts, SQL writes, load generation, environment or secret dumps.
set -u
section() { printf '\n=== %s ===\n' "$1"; }
section "UTC timestamp and uptime"
date -u
uptime
section "Host memory and swap (MiB)"
free -m
section "CPU and memory pressure"
for name in cpu memory io; do
  if [ -r "/proc/pressure/$name" ]; then
    printf '%s\n' "$name"
    cat "/proc/pressure/$name"
  fi
done
section "Filesystem capacity and inodes"
df -h /
df -i /
section "Host activity (5 seconds)"
if command -v vmstat >/dev/null 2>&1; then vmstat 1 5; fi
section "Container resource usage"
if command -v docker >/dev/null 2>&1 && docker info --format '{{.ServerVersion}}' >/dev/null 2>&1; then
  docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}\t{{.NetIO}}\t{{.BlockIO}}\t{{.PIDs}}'
  section "Container status and health"
  docker ps -a --format 'table {{.Names}}\t{{.Status}}\t{{.Size}}'
  section "Docker disk usage summary"
  docker system df
  section "Container memory limits, restarts and OOM indicators"
  docker ps -q | while IFS= read -r id; do
    [ -n "$id" ] || continue
    docker inspect --format '{{.Name}} memory_bytes={{.HostConfig.Memory}} restart_count={{.RestartCount}} oom_killed={{.State.OOMKilled}}' "$id"
  done
else
  printf '%s\n' "Docker access unavailable; rerun with an authorized Docker account."
fi
printf '\n%s\n' "Snapshot only: concurrent-user capacity and per-student bandwidth require a separate controlled benchmark."
