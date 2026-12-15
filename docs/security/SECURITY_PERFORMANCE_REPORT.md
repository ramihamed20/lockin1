# Performance evidence

No before or after runtime samples. The new file walk executes during container builds and reads selected text assets one at a time. Its cost scales with output size. No additional application request, worker, gesture or animation logic was introduced. SBOM generation may increase CI time and registry storage. No measured overhead claim.

Compare baseline and candidate on the same isolated staging hardware, dataset, cache states, browser versions and concurrency. Record three repeated runs with sample counts. Separate cold start and warm use. Report API p50/p95/p99, error rate, CPU, peak RSS, disk, transfer and compressed bundle bytes. Measure startup to interaction, PDF first page and ranged seek, annotation and pinch frame times, Active Study transitions and installed PWA offline startup. Include iPadOS Safari and Android. Bound synthetic traffic to normal staging capacity, stop on health degradation and do not infer peak capacity from smoke tests. Investigate any reproducible regression before approval.

## Phase II

Payment creation now constructs its pricing snapshot before get_or_create, including on retries. Measure repeat-request query counts as well as concurrent retry latency. No runtime baseline or candidate measurements are available.

## Phase III

Node v24.24.0, 100 batches of 1,000 public-header policy calls after 20 warmup batches. Baseline batch-average p50/p95/p99 in microseconds per call were 0.121/0.284/0.457 and candidate 0.243/0.396/0.577. The 100 microsecond local guard is an engineering smoke threshold, not a device SLA. See evidence/phase-iii-local.json. No API, rendering, gesture, resource or concurrency measurements were obtained.

## Phase IV

On Node 24.22.3 the existing header-policy benchmark at f28cebb6 measured batch-average p50/p95/p99 of 0.585/0.945/1.337 microseconds for the legacy predicate and 1.253/2.130/2.632 for the current predicate. This excludes Cache Storage and network time. The worker test observed no network request on a valid public hit. API, device, rendering, resource, image and production bundle comparisons remain blocked.
