# Replay instructions

Use disposable loopback PostgreSQL 18.4, backend dev dependencies and DJANGO_SETTINGS_MODULE=config.settings.test. Set POSTGRES_HOST, POSTGRES_PORT, POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB and LOCKIN_TEST_MEDIA_ROOT to isolated values. Disable external services. Use a separate migrated test database per suite because transactional flushes remove data-migration seeds.

From backend, the results correspond in order to release.txt, previewfinal.txt and intelligence-tests.txt. The last overlaps the first. Coverage was not evaluated.

```sh
python manage.py makemigrations --check --dry-run
python -m pytest -o addopts= -v --tb=short apps/intelligence apps/knowledge apps/study_plans/tests --ignore=apps/study_plans/tests/test_apply_preview.py
python -m pytest -o addopts= -v --tb=short apps/study_plans/tests/test_apply_preview.py
python -m pytest -o addopts= -v --tb=short apps/intelligence apps/knowledge/tests/test_wp02_knowledge_graph.py
```

From frontend use pnpm 11.19.0 and installed Playwright 1.58.2 Chromium and WebKit engines. Use a disposable checkout because browser specs save screenshots under docs. See frontend-targeted.txt, frontend-release.txt and browser-tests.txt. Browser tests use a development server and API fixtures.

```sh
pnpm install --frozen-lockfile
node --test tests/intelligence*.test.js
node scripts/run-release-tests.mjs
node node_modules/vite/bin/vite.js build
node node_modules/@playwright/test/cli.js test --config=audit.config.mjs --workers=1
```

Temporary frontend/audit.config.mjs

```js
import base from "./playwright.config.js";
export default {...base,testMatch:"**/intelligence-*.spec.js", projects:["chromium","webkit"].map(browserName=>({name:browserName,use:{browserName}})),webServer:{command:"node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 4199 --strictPort",url:"http://127.0.0.1:4199"},use:{baseURL:"http://127.0.0.1:4199"}};

```

From repository root run python -m pytest -q scripts/staging/test_staging.py with OpenSSL and POSIX mode semantics. Git for Windows supplied OpenSSL but Windows failed the directory mode assertion.

## Local performance checks

Both workloads write flags, fixture records and media. Use a new synthetic database per run. These databases were cloned from a disposable pytest --nomigrations PostgreSQL schema after teardown. No live credentials or real student accounts.

bench.json came from python bench/intelligence_full_benchmark.py --duration-seconds 65 --output-json PATH. ramp.json records the original invalid retry workload. rampclean.json records the corrected workload. For the latter install waitress 3.0.2 and psutil 7.2.2 only in the disposable test venv. Add the repo bench directory to PYTHONPATH, set BENCH_GUNICORN_PORT to 58172 and POSTGRES_DB to rampclean. Run the following temporary Python file from backend with a fresh output location. The in-process polling thread exercises the actual batch services. RSS includes server, clients and worker.

```python
import os, sys, threading, logging, json, time, urllib3, psutil
from pathlib import Path
from waitress import create_server
import intelligence_http_production_benchmark as b

b.setup_django()
from django.db import connection, close_old_connections
from django.core.wsgi import get_wsgi_application
from apps.intelligence.outbox import process_outbox_batch
from apps.intelligence.decision_engine import process_dirty_concepts_batch

if (
    connection.settings_dict["HOST"] != "127.0.0.1"
    or connection.settings_dict["NAME"] != "rampclean"
):
    raise RuntimeError("Use the isolated local fixture only")


def size():
    with connection.cursor() as c:
        c.execute("select pg_database_size(current_database())")
        return c.fetchone()[0]


logging.disable(logging.WARNING)
world = b.seed_benchmark_world()
b.set_intelligence_flags(True)
server = create_server(
    get_wsgi_application(),
    host="127.0.0.1",
    port=b.GUNICORN_PORT,
    threads=12,
    connection_limit=350,
)
threading.Thread(target=server.run, daemon=True).start()
stop = threading.Event()


def tick():
    while not stop.wait(1):
        process_outbox_batch(batch_size=100, max_seconds=2)
        process_dirty_concepts_batch(batch_size=50, max_seconds=2)
        close_old_connections()


worker = threading.Thread(target=tick, daemon=True)
worker.start()
http = urllib3.PoolManager(maxsize=220, retries=False, timeout=30)
b.prepare_retry_targets(http, world)
out = {"db_bytes_start": size(), "tiers": []}
for k, n in [(20, 6), (100, 4), (200, 3)]:
    t = b.run_concurrency_tier(http, world, k, n, 0, 0, k)
    t["resources"] = {"combined_rss_bytes_at_end": psutil.Process().memory_info().rss}
    print(t)
    out["tiers"].append(t)
stop.set()
worker.join()
out["pre_drain"] = b.collect_pipeline_snapshot()
for i in range(6):
    process_outbox_batch(batch_size=500, max_seconds=5)
    process_dirty_concepts_batch(batch_size=200, max_seconds=5)
out["post_drain"] = b.collect_pipeline_snapshot()
out["db_bytes_end"] = size()
Path(__file__).with_suffix(".json").write_text(json.dumps(out, indent=2))
http.clear()
server.close()
```
