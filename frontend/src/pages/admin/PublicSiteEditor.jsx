import { useState } from "react";
import { request } from "../../api/client.js";
import { ConfirmDialog } from "../../components/shared/ConfirmDialog.jsx";
import { ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { useI18n } from "../../components/I18nProvider.jsx";

const endpoint = "/operations/admin/public-site/";
const fields = /** @type {const} */ ([
  ["heading", "عنوان الصفحة", "Page heading", 140],
  ["lead", "المقدمة", "Introduction", 480],
  ["title", "عنوان محرك البحث", "Search title", 120],
  ["description", "وصف محرك البحث", "Search description", 260]
]);

function EditionForm({ data, endpointPath, images, ar, onChanged }) {
  const [edition, setEdition] = useState(data);
  const [draft, setDraft] = useState(data.draft);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState("");
  const dirty = JSON.stringify(draft) !== JSON.stringify(edition.draft);
  const text = (arabic, english) => ar ? arabic : english;

  async function submit(action) {
    setPending(true);
    setError("");
    setMessage("");
    try {
      const updated = await request(endpointPath, {
        method: "PATCH",
        body: { action, revision: edition.revision, ...(action === "save" ? { draft } : {}) },
        retryable: false
      });
      setEdition(updated);
      setDraft(updated.draft);
      setMessage(text("تم تحديث الصفحة.", "Page updated."));
      setConfirm("");
      onChanged();
    } catch (failure) {
      setError(failure.status === 409
        ? text("تغيّرت الصفحة. أعد تحميلها قبل الحفظ.", "The page changed. Reload it before saving.")
        : failure.message);
    } finally {
      setPending(false);
    }
  }

  function setBlock(index, changes) {
    setDraft({ ...draft, blocks: draft.blocks.map((block, position) => position === index ? { ...block, ...changes } : block) });
  }

  return (
    <form className="panel operations-form" onSubmit={(event) => { event.preventDefault(); submit("save"); }}>
      <div className="panel-title">
        <h2 dir="auto">{edition.label}</h2>
        <span>{edition.visible ? text("منشورة", "Published") : text("مسحوبة", "Withdrawn")}</span>
      </div>
      <fieldset disabled={pending} className="operations-form">
        {fields.map(([name, arabic, english, length]) => (
          <label key={name} className="field">
            <span>{text(arabic, english)}</span>
            <input dir="auto" required maxLength={length} value={draft[name]} onChange={(event) => setDraft({ ...draft, [name]: event.target.value })} />
          </label>
        ))}
        <label className="field">
          <span>{text("صورة من الواجهة", "Interface image")}</span>
          <select value={draft.image} onChange={(event) => setDraft({ ...draft, image: event.target.value })}>
            <option value="">{text("دون صورة", "No image")}</option>
            {images.map((image) => <option key={image.id} value={image.id}>{ar ? image.alt.ar : image.alt.en}</option>)}
          </select>
        </label>
        {draft.blocks.map((block, index) => (
          <fieldset className="operations-form" key={index}>
            <legend>{text("قسم", "Section")} {index + 1}</legend>
            <label className="field"><span>{text("العنوان", "Heading")}</span><input dir="auto" required maxLength={160} value={block.heading} onChange={(event) => setBlock(index, { heading: event.target.value })} /></label>
            <label className="field"><span>{text("النص", "Text")}</span><textarea dir="auto" required maxLength={2500} value={block.text} onChange={(event) => setBlock(index, { text: event.target.value })} /></label>
            <button type="button" className="btn btn-soft compact" onClick={() => setDraft({ ...draft, blocks: draft.blocks.filter((_, position) => index !== position) })}>{text("حذف القسم", "Remove section")}</button>
          </fieldset>
        ))}
        <button type="button" className="btn btn-soft compact" disabled={draft.blocks.length >= 24} onClick={() => setDraft({ ...draft, blocks: [...draft.blocks, { heading: "", text: "" }] })}>{text("إضافة قسم", "Add section")}</button>
      </fieldset>
      {error && <div className="form-alert error" role="alert">{error}</div>}
      {message && <div className="form-alert success" role="status">{message}</div>}
      <div className="operations-actions">
        <button type="submit" className="btn btn-primary" disabled={pending || !dirty}>{text("حفظ المسودة", "Save draft")}</button>
        {dirty
          ? <span>{text("احفظ التغييرات لمعاينتها.", "Save your changes to preview them.")}</span>
          : <a className="btn btn-soft" href={edition.preview_path} target="_blank" rel="noopener noreferrer">{text("معاينة المسودة", "Preview draft")}</a>}
        <button type="button" className="btn btn-outline" disabled={pending || dirty || (edition.visible && !edition.has_draft)} onClick={() => setConfirm("publish")}>{text("نشر", "Publish")}</button>
        {edition.visible && edition.key !== "home" && <button type="button" className="btn btn-outline" disabled={pending || dirty} onClick={() => setConfirm("withdraw")}>{text("سحب الصفحة", "Withdraw page")}</button>}
      </div>
      <ConfirmDialog
        busy={pending}
        open={Boolean(confirm)}
        title={confirm === "publish" ? text("نشر نسخة الصفحة", "Publish page edition") : text("سحب نسخة الصفحة", "Withdraw page edition")}
        message={text("يؤثر هذا الإجراء على النسخة العامة بهذه اللغة.", "This changes the public edition in this language.")}
        confirmLabel={text("تأكيد", "Confirm")}
        onCancel={() => setConfirm("")}
        onConfirm={() => submit(confirm)}
      />
    </form>
  );
}

function Edition({ selection, images, ar, onChanged }) {
  const endpointPath = endpoint + selection;
  const edition = useAsyncData(() => request(endpointPath), [endpointPath]);
  if (edition.loading) return <LoadingPanel />;
  if (edition.error) return <ErrorPanel message={edition.error} onRetry={edition.reload} />;
  return edition.data && <EditionForm data={edition.data} endpointPath={endpointPath} images={images} ar={ar} onChanged={onChanged} />;
}

export default function PublicSiteEditor() {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const [selection, setSelection] = useState(`${ar ? "ar" : "en"}/home`);
  const list = useAsyncData(() => request(endpoint), []);
  if (list.loading) return <LoadingPanel />;
  if (list.error) return <ErrorPanel message={list.error} onRetry={list.reload} />;
  if (!list.data) return null;

  return (
    <section className="operations-workspace">
      <label className="field">
        <span>{ar ? "الصفحة واللغة" : "Page and language"}</span>
        <select value={selection} onChange={(event) => setSelection(event.target.value)}>
          {list.data.results.map((page) => (
            <option key={`${page.language}/${page.key}`} value={`${page.language}/${page.key}`}>{page.language.toUpperCase()} · {page.label}</option>
          ))}
        </select>
      </label>
      <Edition key={selection} selection={selection} images={list.data.images} ar={ar} onChanged={list.reload} />
    </section>
  );
}
