# Performance evidence

No before or after runtime samples. The new file walk executes during container builds and reads selected text assets one at a time. Its cost scales with output size. No additional application request, worker, gesture or animation logic was introduced. SBOM generation may increase CI time and registry storage. No measured overhead claim.

Compare baseline and candidate on the same isolated staging hardware, dataset, cache states, browser versions and concurrency. Record three repeated runs with sample counts. Separate cold start and warm use. Report API p50/p95/p99, error rate, CPU, peak RSS, disk, transfer and compressed bundle bytes. Measure startup to interaction, PDF first page and ranged seek, annotation and pinch frame times, Active Study transitions and installed PWA offline startup. Include iPadOS Safari and Android. Bound synthetic traffic to normal staging capacity, stop on health degradation and do not infer peak capacity from smoke tests. Investigate any reproducible regression before approval.

## Phase II

Payment creation now constructs its pricing snapshot before get_or_create, including on retries. Measure repeat-request query counts as well as concurrent retry latency. No runtime baseline or candidate measurements are available.
