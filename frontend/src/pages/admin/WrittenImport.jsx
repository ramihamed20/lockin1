import { useState } from "react";
import { request } from "../../api/client.js";
import { copyTextToClipboard } from "../../lib/clipboard.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { buildWrittenQuestionPrompt } from "../../lib/writtenQuestionPrompt.js";

export default function WrittenImport({ url, subject, onImported }) {
  const { locale } = useI18n();
  const label = (en, ar) => locale === "ar" ? ar : en;
  const [complete, setComplete] = useState(10);
  const [enumerate, setEnumerate] = useState(10);
  const [explain, setExplain] = useState(10);
  const [raw, setRaw] = useState("");
  const [validated, setValidated] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const total = complete + enumerate + explain;
  const countsValid = total >= 1 && total <= 50 && [complete, enumerate, explain].every(value => Number.isInteger(value) && value >= 0);
  const prompt = buildWrittenQuestionPrompt({ subject, complete, enumerate, explain });
  function changeRaw(value) {
    setRaw(value); setValidated(null); setNotice(""); setError("");
  }
  async function copy() {
    const copied = await copyTextToClipboard(prompt);
    setNotice(copied ? label("Prompt copied.", "تم نسخ البرومت.") : label("Select and copy the prompt manually.", "حدد البرومت وانسخه يدويًا."));
  }
  async function submit(importing) {
    if (busy || !raw.trim() || (importing && !validated)) return;
    setBusy(true); setNotice(""); setError("");
    try {
      const body = JSON.parse(raw);
      const result = await request(url + (importing ? "/import" : "/validate"), { method: "POST", body });
      if (importing) {
        changeRaw("");
        setNotice(label("Imported as drafts: ", "تم الاستيراد كمسودات: ") + result.count);
        onImported();
      } else {
        setValidated(result);
      }
    } catch (failure) {
      setValidated(null);
      setError(failure?.message || label("Invalid JSON or import failed.", "JSON غير صالح أو تعذر الاستيراد."));
    } finally { setBusy(false); }
  }
  return <section className="written-card written-form">
    <h3>{label("AI question generation & import", "توليد الأسئلة بالذكاء الاصطناعي واستيرادها")}</h3>
    <p>{label("Select the question counts, copy the prompt into your AI with the subject sheets, then paste its JSON response. Validate the batch, import drafts, review answers and publish only approved questions.", "حدد عدد الأسئلة، وانسخ البرومت إلى الذكاء الاصطناعي مع شيتات المادة، ثم الصق JSON الناتج. افحصه واستورده كمسودات، وراجع الإجابات قبل نشر الأسئلة المعتمدة.")}</p>
    <div className="written-grid">
      {[{ title: label("Complete", "أكمل"), value: complete, setter: setComplete }, { title: label("Enumerate", "عدّد"), value: enumerate, setter: setEnumerate }, { title: label("Explain / Mention", "علّل / اذكر"), value: explain, setter: setExplain }].map(({ title, value, setter }, index) => <label className="field" key={index}><span>{title}</span><input type="number" min={0} max={50} step={1} value={value} onChange={(event) => setter(Number(event.target.value))} /></label>)}
    </div>
    <p>{label("Total questions", "إجمالي الأسئلة")}: {total} / 50</p>
    {!countsValid && <p role="alert">{label("Choose between 1 and 50 questions per batch.", "اختر من 1 إلى 50 سؤالًا في الدفعة.")}</p>}
    <details><summary>{label("Full AI prompt & JSON example", "البرومت الكامل ومثال JSON")}</summary><textarea aria-label={label("AI generation prompt", "برومت توليد الأسئلة")} dir="ltr" readOnly rows={15} value={prompt} /></details>
    <button className="btn btn-soft" type="button" disabled={!countsValid} onClick={copy}>{label("Copy AI prompt", "نسخ البرومت")}</button>
    <label className="field"><span>{label("Paste generated JSON", "الصق JSON الناتج")}</span><textarea dir="ltr" rows={9} value={raw} disabled={busy} onChange={(event) => changeRaw(event.target.value)} placeholder='{"schema_version":"lockin.written.v1","questions":[]}' /></label>
    {validated && <p role="status">{label("Validated: ", "تم التحقق: ")}{validated.count} · {label("Complete", "أكمل")} {validated.counts.complete} · {label("Enumerate", "عدّد")} {validated.counts.enumerate} · {label("Explain", "علّل / اذكر")} {validated.counts.explain}</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <button className="btn btn-soft" type="button" disabled={busy || !raw.trim()} onClick={() => submit(false)}>{label("Validate JSON", "التحقق من JSON")}</button>
    <button className="btn btn-primary" type="button" disabled={busy || !validated} onClick={() => submit(true)}>{label("Import as drafts", "استيراد كمسودات")}</button>
  </section>;
}
