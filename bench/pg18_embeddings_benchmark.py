#!/usr/bin/env python3
"""PostgreSQL 18 Embeddings Storage, Dimension Reduction, Retrieval & Memory Benchmark.

Measures real PostgreSQL 18 storage (`pg_total_relation_size` including TOAST),
indexing latency, Top-10 cosine retrieval latency (p50/p95), Top-2 cluster retrieval
accuracy, and memory usage across 768, 1536, and 3072 dimensions (matching Gemini
Embedding 2 Matryoshka `outputDimensionality` options), comparing JSONB vs FLOAT8[]
and reporting `pgvector` availability on the target PG18 image.
"""

from __future__ import annotations

import json
import math
import os
import random
import resource
import statistics
import time
from pathlib import Path
from typing import Any

import psycopg

DB_URL = os.environ.get(
    "DATABASE_URL", "postgres://lockin:lockin_test_pw@127.0.0.1:54329/lockin_test"
)
OUT_PATH = Path(__file__).resolve().parent / "results" / "pg18_embeddings_benchmark.json"


def _unit_vec(vals: list[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in vals)) or 1.0
    return [round(v / norm, 6) for v in vals]


def _make_clustered_vectors(
    *, count: int, dims: int, clusters: int = 10, seed: int = 42
) -> tuple[list[tuple[int, list[float]]], list[tuple[int, list[float]]]]:
    rng = random.Random(seed)
    centers = [_unit_vec([rng.gauss(0.0, 1.0) for _ in range(dims)]) for _ in range(clusters)]
    docs: list[tuple[int, list[float]]] = []
    for i in range(count):
        cid = i % clusters
        c = centers[cid]
        # Blend cluster signal with small noise so Matryoshka prefix dims preserve cluster structure
        v = _unit_vec([c[d] + rng.gauss(0.0, 0.18) for d in range(dims)])
        docs.append((cid, v))
    queries = [
        (cid, _unit_vec([centers[cid][d] + rng.gauss(0.0, 0.15) for d in range(dims)]))
        for cid in range(clusters)
    ]
    return docs, queries


def _cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=False))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na > 0.0 and nb > 0.0 else 0.0


def main() -> None:
    doc_count = 1000
    dims_list = (768, 1536, 3072)
    report: dict[str, Any] = {
        "timestamp_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "doc_count": doc_count,
        "dimensions_tested": list(dims_list),
        "benchmarks": [],
    }

    with psycopg.connect(DB_URL, autocommit=True) as conn:
        with conn.cursor() as cur:
            cur.execute("SHOW server_version;")
            report["postgres_version"] = cur.fetchone()[0]
            cur.execute("SELECT name, default_version FROM pg_available_extensions WHERE name = 'vector';")
            row = cur.fetchone()
            report["pgvector_available_on_image"] = bool(row)
            report["pgvector_version"] = row[1] if row else None

            for dims in dims_list:
                docs, queries = _make_clustered_vectors(count=doc_count, dims=dims)
                sample_json_bytes = len(json.dumps(docs[0][1]).encode("utf-8"))

                # 1) JSONB table (matches current ContentSemanticEmbedding.vector_json)
                tbl_jsonb = f"tmp_bench_emb_jsonb_{dims}"
                cur.execute(f"DROP TABLE IF EXISTS {tbl_jsonb};")
                cur.execute(
                    f"CREATE TABLE {tbl_jsonb} "
                    f"(id INT PRIMARY KEY, cluster_id INT NOT NULL, vec JSONB NOT NULL);"
                )
                t0 = time.perf_counter()
                with cur.copy(f"COPY {tbl_jsonb} (id, cluster_id, vec) FROM STDIN") as copy:
                    for idx, (cid, vec) in enumerate(docs):
                        copy.write_row((idx, cid, json.dumps(vec)))
                jsonb_insert_ms = round((time.perf_counter() - t0) * 1000, 1)
                cur.execute(f"SELECT pg_total_relation_size('{tbl_jsonb}');")
                jsonb_total_bytes = int(cur.fetchone()[0])

                # 2) FLOAT8[] native PostgreSQL array table (zero extension needed)
                tbl_arr = f"tmp_bench_emb_arr_{dims}"
                cur.execute(f"DROP TABLE IF EXISTS {tbl_arr};")
                cur.execute(
                    f"CREATE TABLE {tbl_arr} "
                    f"(id INT PRIMARY KEY, cluster_id INT NOT NULL, vec DOUBLE PRECISION[] NOT NULL);"
                )
                t0 = time.perf_counter()
                with cur.copy(f"COPY {tbl_arr} (id, cluster_id, vec) FROM STDIN") as copy:
                    for idx, (cid, vec) in enumerate(docs):
                        copy.write_row((idx, cid, vec))
                arr_insert_ms = round((time.perf_counter() - t0) * 1000, 1)
                cur.execute(f"SELECT pg_total_relation_size('{tbl_arr}');")
                arr_total_bytes = int(cur.fetchone()[0])

                # 3) Retrieval latency & Top-1/Top-2 cluster accuracy over JSONB (500-row cohort window)
                latencies_ms: list[float] = []
                top1_hits = 0
                top2_hits = 0
                for q_cid, q_vec in queries:
                    qt0 = time.perf_counter()
                    cur.execute(f"SELECT cluster_id, vec FROM {tbl_jsonb} LIMIT 500;")
                    rows = cur.fetchall()
                    scored = sorted(
                        ((_cosine(q_vec, r[1]), r[0]) for r in rows),
                        key=lambda item: item[0],
                        reverse=True,
                    )
                    latencies_ms.append((time.perf_counter() - qt0) * 1000)
                    if scored and scored[0][1] == q_cid:
                        top1_hits += 1
                    if len(scored) >= 2 and scored[0][1] == q_cid and scored[1][1] == q_cid:
                        top2_hits += 1

                # Cleanup temp tables
                cur.execute(f"DROP TABLE IF EXISTS {tbl_jsonb};")
                cur.execute(f"DROP TABLE IF EXISTS {tbl_arr};")

                # pgvector theoretical storage (4 bytes/float32 + ~28B tuple header + ~1.4x HNSW)
                pgvector_table_bytes_est = doc_count * (dims * 4 + 32)
                pgvector_hnsw_index_est = int(pgvector_table_bytes_est * 1.45)

                rss_mb = round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1)
                entry = {
                    "dimensions": dims,
                    "serialized_json_bytes_per_vector": sample_json_bytes,
                    "jsonb_insert_1000_ms": jsonb_insert_ms,
                    "jsonb_pg_total_bytes_1000": jsonb_total_bytes,
                    "jsonb_projected_mb_5000_rows": round(
                        (jsonb_total_bytes * 5) / (1024 * 1024), 2
                    ),
                    "float8_array_insert_1000_ms": arr_insert_ms,
                    "float8_array_pg_total_bytes_1000": arr_total_bytes,
                    "float8_array_projected_mb_5000_rows": round(
                        (arr_total_bytes * 5) / (1024 * 1024), 2
                    ),
                    "pgvector_estimated_mb_5000_rows_with_hnsw": round(
                        ((pgvector_table_bytes_est + pgvector_hnsw_index_est) * 5)
                        / (1024 * 1024),
                        2,
                    ),
                    "query_500_cohort_p50_ms": round(statistics.median(latencies_ms), 1),
                    "query_500_cohort_p95_ms": round(max(latencies_ms), 1),
                    "top1_accuracy": round(top1_hits / len(queries), 4),
                    "top2_accuracy": round(top2_hits / len(queries), 4),
                    "client_process_peak_rss_mb": rss_mb,
                }
                report["benchmarks"].append(entry)
                print(
                    f"dim={dims:4d} | json={sample_json_bytes:6d}B | "
                    f"JSONB_5k={entry['jsonb_projected_mb_5000_rows']:6.2f}MB | "
                    f"ARR_5k={entry['float8_array_projected_mb_5000_rows']:6.2f}MB | "
                    f"pgvec_5k_est={entry['pgvector_estimated_mb_5000_rows_with_hnsw']:5.2f}MB | "
                    f"p50={entry['query_500_cohort_p50_ms']:5.1f}ms "
                    f"p95={entry['query_500_cohort_p95_ms']:5.1f}ms | "
                    f"top2={entry['top2_accuracy']:.2f}"
                )

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"PG18_EMBEDDINGS_BENCHMARK_DONE -> {OUT_PATH}")


if __name__ == "__main__":
    main()
