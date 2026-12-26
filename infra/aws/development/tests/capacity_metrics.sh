report_capacity_metrics() {
  result=$?
  if [ -r /sys/fs/cgroup/memory.peak ] && [ -r /sys/fs/cgroup/cpu.stat ] && [ -r /sys/fs/cgroup/memory.events ]; then
    printf 'CAPACITY_CGROUP_MEMORY_PEAK_BYTES='
    cat /sys/fs/cgroup/memory.peak
    awk '/^usage_usec / {print "CAPACITY_CGROUP_CPU_USAGE_USEC=" $2}' /sys/fs/cgroup/cpu.stat
    awk '/^oom / {print "CAPACITY_CGROUP_OOM=" $2} /^oom_kill / {print "CAPACITY_CGROUP_OOM_KILL=" $2}' /sys/fs/cgroup/memory.events
  else
    echo 'CAPACITY_CGROUP_METRICS_UNAVAILABLE'
  fi
  exit "$result"
}
trap report_capacity_metrics EXIT
