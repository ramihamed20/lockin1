import { useCallback, useEffect, useState } from "react";
import { intelligenceApi } from "../../api/intelligence.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";

export default function KnowledgeGraphAdmin({ canManage = false }) {
  const { locale } = useI18n();
  const isAr = locale === "ar";
  const tr = useCallback((en, ar) => (isAr ? ar : en), [isAr]);

  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [selected, setSelected] = useState(null);

  const [newKey, setNewKey] = useState("");
  const [newTitleEn, setNewTitleEn] = useState("");
  const [newTitleAr, setNewTitleAr] = useState("");
  const [newDomain, setNewDomain] = useState("physiology");
  const [newYear, setNewYear] = useState("1");

  const [relFrom, setRelFrom] = useState("");
  const [relTo, setRelTo] = useState("");
  const [relType, setRelType] = useState("prerequisite");

  const [anchorTargetId, setAnchorTargetId] = useState("");
  const [anchorTargetType, setAnchorTargetType] = useState("question_version");
  const [coverage, setCoverage] = useState(null);
  const [suggestions, setSuggestions] = useState([]);
  const [bulkJson, setBulkJson] = useState("");

  const loadConcepts = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [res, cov] = await Promise.all([
        intelligenceApi.adminListConcepts({
          q: query.trim() || undefined,
          status: statusFilter || undefined,
        }),
        intelligenceApi.adminMappingCoverage().catch(() => null),
      ]);
      setItems(res.results || res.items || []);
      if (cov) setCoverage(cov);
    } catch (err) {
      setError(err?.message || tr("Failed to load concepts.", "تعذر تحميل المفاهيم."));
    } finally {
      setLoading(false);
    }
  }, [query, statusFilter, tr]);

  useEffect(() => {
    void loadConcepts();
  }, [loadConcepts]);

  async function refreshSelected(id) {
    if (!id) return;
    const detail = await intelligenceApi.adminConceptDetail(id);
    setSelected(detail);
  }

  async function handleCreateConcept(e) {
    e.preventDefault();
    setError("");
    setStatusMessage("");
    try {
      const created = await intelligenceApi.adminCreateConcept({
        canonical_key: newKey.trim(),
        title_en: newTitleEn.trim(),
        title_ar: newTitleAr.trim(),
        domain: newDomain.trim(),
        academic_year: Number(newYear) || null,
      });
      setNewKey("");
      setNewTitleEn("");
      setNewTitleAr("");
      setStatusMessage(
        tr(
          `Draft concept '${created.canonical_key}' created (requires explicit human Publish).`,
          `تم إنشاء مسودة المفهوم '${created.canonical_key}' (يتطلب نشراً بشرياً صريحاً).`
        )
      );
      await loadConcepts();
      await refreshSelected(created.id);
    } catch (err) {
      setError(err?.message || tr("Could not create concept.", "تعذر إنشاء المفهوم."));
    }
  }

  async function handlePublish(conceptId) {
    setError("");
    setStatusMessage("");
    try {
      await intelligenceApi.adminPublishConcept(conceptId);
      setStatusMessage(tr("Concept published for student mastery tracking.", "تم نشر المفهوم بنجاح."));
      await loadConcepts();
      if (selected?.id === conceptId) await refreshSelected(conceptId);
    } catch (err) {
      setError(err?.message || tr("Publish failed.", "تعذر النشر."));
    }
  }

  async function handleCreateRelation(e) {
    e.preventDefault();
    setError("");
    setStatusMessage("");
    try {
      const rel = await intelligenceApi.adminCreateRelation({
        from_concept_id: relFrom,
        to_concept_id: relTo,
        relation_type: relType,
        strength: 0.85,
      });
      setStatusMessage(
        tr(
          `Relation draft created (${rel.relation_type}). Approve it to activate.`,
          `تم إنشاء مسودة العلاقة (${rel.relation_type}).`
        )
      );
      if (selected?.id) await refreshSelected(selected.id);
    } catch (err) {
      setError(
        err?.message ||
          tr(
            "Relation rejected (cycles in prerequisite graph are forbidden).",
            "تم رفض العلاقة (يُمنع وجود دورات في شجرة المتطلبات)."
          )
      );
    }
  }

  async function handleApproveRelation(relId) {
    setError("");
    setStatusMessage("");
    try {
      await intelligenceApi.adminApproveRelation(relId);
      setStatusMessage(tr("Prerequisite relation approved.", "تم اعتماد العلاقة."));
      if (selected?.id) await refreshSelected(selected.id);
    } catch (err) {
      setError(err?.message || tr("Approval failed.", "تعذر الاعتماد."));
    }
  }

  async function handleAddAnchor(e) {
    e.preventDefault();
    if (!selected?.id || !anchorTargetId.trim()) return;
    setError("");
    setStatusMessage("");
    try {
      const anchor = await intelligenceApi.adminCreateAnchor({
        concept_id: selected.id,
        target_type: anchorTargetType,
        target_id: anchorTargetId.trim(),
      });
      setAnchorTargetId("");
      setStatusMessage(
        tr(`Draft content anchor created (${anchor.target_type}).`, "تم إنشاء رابط محتوى كمسودة.")
      );
      await refreshSelected(selected.id);
    } catch (err) {
      setError(err?.message || tr("Could not create anchor.", "تعذر إنشاء الرابط."));
    }
  }

  async function handleApproveAnchor(anchorId) {
    setError("");
    try {
      await intelligenceApi.adminReviewAnchor(anchorId, { review_status: "approved" });
      setStatusMessage(tr("Content anchor approved.", "تم اعتماد رابط المحتوى."));
      if (selected?.id) await refreshSelected(selected.id);
      await loadConcepts();
    } catch (err) {
      setError(err?.message || tr("Anchor review failed.", "تعذر اعتماد الرابط."));
    }
  }

  async function handleSuggestMappings(createDrafts) {
    setError("");
    setStatusMessage("");
    try {
      const res = await intelligenceApi.adminSuggestAnchors({
        limit: 50,
        create_drafts: createDrafts,
      });
      setSuggestions(res.suggestions || []);
      setStatusMessage(
        tr(
          `Found ${res.suggestions_count || 0} deterministic mapping suggestions (${res.drafts_created || 0} saved as DRAFT).`,
          `تم العثور على ${res.suggestions_count || 0} اقتراح ربط حتمي (${res.drafts_created || 0} مسودة).`
        )
      );
      if (createDrafts) await loadConcepts();
    } catch (err) {
      setError(err?.message || tr("Could not generate suggestions.", "تعذر توليد الاقتراحات."));
    }
  }

  async function handleBulkReviewSuggestions(reviewStatus) {
    const anchorIds = suggestions.map((s) => s.anchor_id).filter(Boolean);
    if (!anchorIds.length) return;
    setError("");
    setStatusMessage("");
    try {
      const res = await intelligenceApi.adminBulkReviewAnchors(anchorIds, reviewStatus);
      setStatusMessage(
        tr(
          `Bulk ${reviewStatus}: ${res.updated_count || 0} content anchors updated.`,
          `تم تحديث ${res.updated_count || 0} رابط محتوى (${reviewStatus}).`
        )
      );
      setSuggestions([]);
      await loadConcepts();
    } catch (err) {
      setError(err?.message || tr("Bulk anchor review failed.", "تعذرت المراجعة الجماعية."));
    }
  }

  async function handleBulkImport(e) {
    e.preventDefault();
    setError("");
    setStatusMessage("");
    try {
      const parsed = JSON.parse(bulkJson);
      const res = await intelligenceApi.adminBulkImportConcepts(parsed);
      setBulkJson("");
      setStatusMessage(
        tr(
          `Batch import complete: ${res.created_concepts || 0} draft concepts, ${res.created_aliases || 0} pending aliases, ${res.created_relations || 0} draft relations.`,
          `اكتمل الاستيراد الجماعي: ${res.created_concepts || 0} مفهوم مسودة، ${res.created_aliases || 0} مرادف، ${res.created_relations || 0} علاقة.`
        )
      );
      await loadConcepts();
    } catch (err) {
      setError(err?.message || tr("Batch import failed (check JSON or cycle guard).", "تعذر الاستيراد الجماعي."));
    }
  }

  return (
    <div className="a3-stack" data-testid="admin-knowledge-graph">
      <div className="a3-card">
        <p style={{ margin: 0, opacity: 0.85 }}>
          {tr(
            "Human-verified scientific Knowledge Graph. All new concepts, relations, and anchors start as DRAFT; PostgreSQL advisory-locked recursive cycle detection prevents prerequisite cycles of any length.",
            "الرسم المعرفي العلمي المُراجَع بشرياً. تبدأ كل المفاهيم والعلاقات والروابط كمسودة، ويمنع نظام فحص الدورات أي علاقة دائرية مهما كان عمقها."
          )}
        </p>
      </div>

      {error && <ErrorPanel message={error} />}
      {statusMessage && (
        <div className="a3-card" role="status" data-testid="kg-status-msg">
          <strong>{statusMessage}</strong>
        </div>
      )}

      {canManage && (
        <div className="a3-grid-2">
          <form className="a3-card" onSubmit={handleCreateConcept} data-testid="kg-create-concept-form">
            <h3>{tr("Create Draft Canonical Concept", "إنشاء مسودة مفهوم علمي")}</h3>
            <div className="a3-form-grid">
              <label>
                <span>{tr("Canonical Key", "المعرّف القياسي")}</span>
                <input
                  required
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  placeholder="med.physio.cardiac_output"
                  data-testid="kg-input-key"
                />
              </label>
              <label>
                <span>{tr("Title (English)", "العنوان بالإنجليزية")}</span>
                <input
                  required
                  value={newTitleEn}
                  onChange={(e) => setNewTitleEn(e.target.value)}
                  placeholder="Cardiac Output"
                  data-testid="kg-input-title-en"
                />
              </label>
              <label>
                <span>{tr("Title (Arabic)", "العنوان بالعربية")}</span>
                <input
                  value={newTitleAr}
                  onChange={(e) => setNewTitleAr(e.target.value)}
                  placeholder="النتاج القلبي"
                  data-testid="kg-input-title-ar"
                />
              </label>
              <label>
                <span>{tr("Domain", "المجال")}</span>
                <input
                  value={newDomain}
                  onChange={(e) => setNewDomain(e.target.value)}
                  placeholder="physiology"
                />
              </label>
              <label>
                <span>{tr("Academic Year", "السنة الدراسية")}</span>
                <input
                  type="number"
                  min="1"
                  max="7"
                  value={newYear}
                  onChange={(e) => setNewYear(e.target.value)}
                />
              </label>
            </div>
            <button type="submit" className="btn btn-primary" data-testid="kg-create-submit">
              {tr("Create Draft Concept", "حفظ كمسودة")}
            </button>
          </form>

          <form className="a3-card" onSubmit={handleCreateRelation} data-testid="kg-create-relation-form">
            <h3>{tr("Add Concept Relation (Cycle-Guarded)", "إضافة علاقة متطلب سابق")}</h3>
            <div className="a3-form-grid">
              <label>
                <span>{tr("From Concept (Prerequisite)", "من مفهوم (المتطلب)")}</span>
                <select
                  required
                  value={relFrom}
                  onChange={(e) => setRelFrom(e.target.value)}
                  data-testid="kg-rel-from"
                >
                  <option value="">{tr("Select concept…", "اختر مفهوماً…")}</option>
                  {items.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.canonical_key} — {c.title_en}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{tr("To Concept (Target)", "إلى مفهوم (الهدف)")}</span>
                <select
                  required
                  value={relTo}
                  onChange={(e) => setRelTo(e.target.value)}
                  data-testid="kg-rel-to"
                >
                  <option value="">{tr("Select concept…", "اختر مفهوماً…")}</option>
                  {items.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.canonical_key} — {c.title_en}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{tr("Relation Type", "نوع العلاقة")}</span>
                <select value={relType} onChange={(e) => setRelType(e.target.value)}>
                  <option value="prerequisite">prerequisite</option>
                  <option value="part_of">part_of</option>
                  <option value="related">related</option>
                  <option value="confused_with">confused_with</option>
                </select>
              </label>
            </div>
            <button type="submit" className="btn btn-primary" data-testid="kg-rel-submit">
              {tr("Create Relation", "إضافة العلاقة")}
            </button>
          </form>
        </div>
      )}

      <div className="a3-card">
        <div className="a3-toolbar" style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr("Search canonical key or title…", "ابحث في المفاهيم…")}
          />
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">{tr("All statuses", "كل الحالات")}</option>
            <option value="draft">draft</option>
            <option value="published">published</option>
            <option value="deprecated">deprecated</option>
            <option value="merged">merged</option>
          </select>
        </div>

        {loading ? (
          <LoadingPanel variant="admin-list" />
        ) : (
          <div style={{ overflowX: "auto", maxWidth: "100%" }}>
          <table className="a3-table" data-testid="kg-concepts-table">
            <thead>
              <tr>
                <th>{tr("Key", "المعرّف")}</th>
                <th>{tr("Title", "العنوان")}</th>
                <th>{tr("Domain / Year", "المجال / السنة")}</th>
                <th>{tr("Status", "الحالة")}</th>
                <th>{tr("Actions", "الإجراءات")}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.id} data-testid={`kg-row-${c.canonical_key}`}>
                  <td><code>{c.canonical_key}</code></td>
                  <td>{isAr ? c.title_ar || c.title_en : c.title_en}</td>
                  <td>{c.domain}{c.academic_year ? ` · Y${c.academic_year}` : ""}</td>
                  <td><span className={`a3-pill a3-pill--${c.status}`}>{c.status}</span></td>
                  <td style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => refreshSelected(c.id)}
                    >
                      {tr("Inspect", "عرض")}
                    </button>
                    {canManage && c.status === "draft" && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => handlePublish(c.id)}
                        data-testid={`kg-publish-${c.canonical_key}`}
                      >
                        {tr("Publish", "نشر")}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={5}>{tr("No canonical concepts yet.", "لا توجد مفاهيم بعد.")}</td>
                </tr>
              )}
            </tbody>
          </table>
          </div>
        )}
      </div>

      {selected && (
        <div className="a3-card" data-testid="kg-concept-inspector">
          <h3>
            {selected.title_en} ({selected.canonical_key}) — <em>{selected.status}</em>
          </h3>
          <h4>{tr("Outgoing & Incoming Relations", "العلاقات")}</h4>
          <ul>
            {[...(selected.outgoing_relations || []), ...(selected.incoming_relations || [])].map((r) => (
              <li key={r.id} style={{ marginBottom: "0.35rem" }}>
                <code>{r.relation_type}</code> · {r.from_canonical_key || selected.canonical_key} →{" "}
                {r.to_canonical_key || selected.canonical_key} ({r.review_status}){" "}
                {canManage && r.review_status === "draft" && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => handleApproveRelation(r.id)}
                  >
                    {tr("Approve", "اعتماد")}
                  </button>
                )}
              </li>
            ))}
          </ul>

          <h4>{tr("Content Anchors", "روابط المحتوى")}</h4>
          <ul>
            {(selected.anchors || []).map((a) => (
              <li key={a.id} style={{ marginBottom: "0.35rem" }}>
                <code>{a.target_type}</code>: {a.target_id} ({a.review_status}){" "}
                {canManage && a.review_status === "draft" && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => handleApproveAnchor(a.id)}
                  >
                    {tr("Approve Anchor", "اعتماد الرابط")}
                  </button>
                )}
              </li>
            ))}
          </ul>

          {canManage && (
            <form onSubmit={handleAddAnchor} style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginTop: "0.75rem" }}>
              <select value={anchorTargetType} onChange={(e) => setAnchorTargetType(e.target.value)}>
                <option value="question_version">question_version</option>
                <option value="pdf_page_range">pdf_page_range</option>
                <option value="active_study_question">active_study_question</option>
                <option value="written_question">written_question</option>
              </select>
              <input
                value={anchorTargetId}
                onChange={(e) => setAnchorTargetId(e.target.value)}
                placeholder={tr("Target ID / UUID", "معرّف المصدر")}
              />
              <button type="submit" className="btn btn-secondary">
                {tr("Add Draft Anchor", "إضافة رابط مسودة")}
              </button>
            </form>
          )}
        </div>
      )}

      {coverage && (
        <div className="a3-card" data-testid="kg-mapping-coverage">
          <h3>{tr("Mapping Coverage & Unmapped Content", "تغطية الربط والمحتوى غير المربوط")}</h3>
          <p style={{ margin: "0 0 0.75rem", opacity: 0.85 }}>
            {tr("Question Bank:", "بنك الأسئلة:")}{" "}
            <strong>
              {coverage.question_bank?.approved_mapped ?? 0}/
              {coverage.question_bank?.total_questions ?? 0} (
              {coverage.question_bank?.coverage_pct ?? 0}%)
            </strong>{" "}
            · {tr("Drafts:", "مسودات:")} {coverage.question_bank?.draft_mapped ?? 0} ·{" "}
            {tr("Unmapped:", "غير مربوط:")} {coverage.question_bank?.unmapped ?? 0} ·{" "}
            {tr("Sheets:", "الشيتات:")}{" "}
            <strong>
              {coverage.sheets_summary?.mapped_sheets ?? 0}/
              {coverage.sheets_summary?.total_sheets ?? 0} (
              {coverage.sheets_summary?.coverage_pct ?? 0}%)
            </strong>
            {coverage.companion_cards ? (
              <>
                {" "}
                · {tr("Companion Cards:", "بطاقات الرفيق:")}{" "}
                <strong>
                  {coverage.companion_cards.approved_mapped ?? 0}/
                  {coverage.companion_cards.total_cards ?? 0} (
                  {coverage.companion_cards.coverage_pct ?? 0}%)
                </strong>
              </>
            ) : null}
          </p>

          {(coverage.by_subject || []).length > 0 && (
            <div style={{ overflowX: "auto", marginBottom: "0.75rem" }}>
              <table className="a3-table">
                <thead>
                  <tr>
                    <th>{tr("Subject", "المادة")}</th>
                    <th>{tr("Approved", "معتمد")}</th>
                    <th>{tr("Draft", "مسودة")}</th>
                    <th>{tr("Unmapped", "غير مربوط")}</th>
                    <th>{tr("Coverage", "التغطية")}</th>
                  </tr>
                </thead>
                <tbody>
                  {coverage.by_subject.map((s) => (
                    <tr key={s.academic_node_id}>
                      <td>{s.title}</td>
                      <td>{s.approved_mapped}</td>
                      <td>{s.draft_mapped}</td>
                      <td>{s.unmapped}</td>
                      <td>{s.coverage_pct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {(coverage.unmapped_questions || []).length > 0 && (
            <details>
              <summary>
                {tr(
                  `Unmapped Questions (${coverage.unmapped_questions.length} shown)`,
                  `الأسئلة غير المربوطة (${coverage.unmapped_questions.length})`
                )}
              </summary>
              <ul>
                {coverage.unmapped_questions.slice(0, 15).map((q) => (
                  <li key={q.question_version_id}>
                    <strong>{q.academic_node_title}</strong>
                    {q.source_page ? ` · p.${q.source_page}` : ""} · {q.prompt_preview}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      {canManage && (
        <div className="a3-grid-2">
          <div className="a3-card" data-testid="kg-deterministic-suggest">
            <h3>{tr("Deterministic Mapping Assistant (No AI)", "مساعد الربط الحتمي (بدون ذكاء اصطناعي)")}</h3>
            <p style={{ margin: "0 0 0.75rem", opacity: 0.85 }}>
              {tr(
                "Matches verified ConceptSources, source pages, topics, and bilingual aliases into reviewable DRAFT anchors. Nothing is auto-published.",
                "يطابق المصادر الموثقة وأرقام الصفحات والمرادفات ثنائية اللغة إلى مسودات قابلة للمراجعة. لا يتم نشر أي ربط تلقائياً."
              )}
            </p>
            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.75rem" }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => handleSuggestMappings(false)}
                data-testid="kg-suggest-preview-btn"
              >
                {tr("Preview Suggestions", "معاينة الاقتراحات")}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => handleSuggestMappings(true)}
                data-testid="kg-suggest-drafts-btn"
              >
                {tr("Generate Draft Anchors", "توليد مسودات الربط")}
              </button>
              {suggestions.some((s) => s.anchor_id) && (
                <>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => handleBulkReviewSuggestions("approved")}
                    data-testid="kg-bulk-approve-anchors-btn"
                  >
                    {tr("Bulk Approve Drafts", "اعتماد جماعي")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => handleBulkReviewSuggestions("rejected")}
                    data-testid="kg-bulk-reject-anchors-btn"
                  >
                    {tr("Bulk Reject Drafts", "رفض جماعي")}
                  </button>
                </>
              )}
            </div>
            {suggestions.length > 0 && (
              <div style={{ overflowX: "auto" }}>
                <table className="a3-table">
                  <thead>
                    <tr>
                      <th>{tr("Concept", "المفهوم")}</th>
                      <th>{tr("Target", "المصدر")}</th>
                      <th>{tr("Method", "الطريقة")}</th>
                      <th>{tr("Conf.", "الثقة")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {suggestions.slice(0, 20).map((s, i) => (
                      <tr key={`${s.concept_id}-${s.target_id}-${i}`}>
                        <td>{s.canonical_key}</td>
                        <td>
                          <code>{s.target_type}</code>
                        </td>
                        <td>{s.match_method}</td>
                        <td>{Math.round((s.confidence || 0) * 100)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <form className="a3-card" onSubmit={handleBulkImport} data-testid="kg-bulk-import-form">
            <h3>{tr("Batch Import Concepts & Aliases (JSON)", "استيراد جماعي للمفاهيم والمرادفات")}</h3>
            <label style={{ display: "block", marginBottom: "0.5rem" }}>
              <span>{tr("Structured JSON payload (all created as DRAFT)", "بيانات JSON منظمة")}</span>
              <textarea
                rows={4}
                style={{ width: "100%", boxSizing: "border-box" }}
                value={bulkJson}
                onChange={(e) => setBulkJson(e.target.value)}
                placeholder='{"concepts":[{"canonical_key":"med.cardio.ecg","title_en":"ECG","title_ar":"تخطيط القلب","domain":"cardiology","aliases":["electrocardiogram"]}]}'
                data-testid="kg-bulk-import-input"
              />
            </label>
            <button type="submit" className="btn btn-primary" data-testid="kg-bulk-import-submit">
              {tr("Import Draft Batch", "استيراد الدفعة كمسودة")}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
