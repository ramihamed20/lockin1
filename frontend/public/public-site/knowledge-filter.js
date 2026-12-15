// No third-party search service, tracking, or account requests.
(() => {
  const normalize = (value) => value.normalize("NFKC").toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").trim();
  for (const input of document.querySelectorAll("[data-knowledge-filter]")) {
    const id = input.dataset.knowledgeFilter;
    const list = document.getElementById(id);
    const status = document.querySelector('[data-knowledge-count="' + id + '"]');
    const wrapper = input.closest(".knowledge-filter");
    if (!list || !status || !wrapper) continue;
    const rows = Array.from(list.children, row => ({ row, text: normalize(row.textContent || "") }));
    const ar = document.documentElement.lang === "ar";
    function update() {
      const terms = normalize(input.value).split(/\s+/).filter(Boolean);
      let count = 0;
      for (const { row, text } of rows) {
        const match = terms.every(term => text.includes(term));
        row.hidden = !match;
        if (match) count++;
      }
      status.textContent = count ? (ar ? count + " نتيجة" : count + " results")
        : (ar ? "لا توجد نتائج مطابقة" : "No matching results");
    }
    input.addEventListener("input", update);
    wrapper.hidden = false;
    update();
  }
})();
