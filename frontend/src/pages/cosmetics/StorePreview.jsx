import { useState } from "react";
import { useI18n } from "../../components/I18nProvider.jsx";
import ThemePreviewGallery from "./ThemePreviewGallery.jsx";
import DecorationGallery from "./DecorationGallery.jsx";
import ExtraCosmeticsGallery from "./ExtraCosmeticsGallery.jsx";
import InventoryGallery from "./InventoryGallery.jsx";
import PublishedThemeGallery from "./PublishedThemeGallery.jsx";

export default function StorePreview({ initialCategory = "themes", allowInventory = false }) {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const [category, setCategory] = useState(initialCategory === "decorations" ? "decorations" : "themes");
  return (
    <div className="decoration-gallery" data-testid="store-preview">
      <div className="cosmetic-store-switch" role="group" aria-label={ar ? "أقسام المتجر" : "Store sections"}>
        <button type="button" className="btn btn-soft" aria-pressed={category === "themes"} onClick={() => setCategory("themes")}>{ar ? "المظاهر" : "Themes"}</button>
        <button type="button" className="btn btn-soft" aria-pressed={category === "decorations"} onClick={() => setCategory("decorations")}>{ar ? "الإطارات والخلفيات والمؤقت" : "Frames, banners and timers"}</button>
        <button type="button" className="btn btn-soft" aria-pressed={category === "extras"} onClick={() => setCategory("extras")}>{ar ? "الشخصيات والتأثيرات" : "Characters and effects"}</button>
        {allowInventory && <button type="button" className="btn btn-soft" aria-pressed={category === "published"} onClick={() => setCategory("published")}>{ar ? "المظاهر المنشورة" : "Published themes"}</button>}
        {allowInventory && <button type="button" className="btn btn-soft" aria-pressed={category === "inventory"} onClick={() => setCategory("inventory")}>{ar ? "مقتنياتي" : "My collection"}</button>}
      </div>
      {category === "themes" ? <ThemePreviewGallery allowStudio /> : category === "extras" ? <ExtraCosmeticsGallery /> : allowInventory && category === "inventory" ? <InventoryGallery /> : allowInventory && category === "published" ? <PublishedThemeGallery /> : <DecorationGallery />}
    </div>
  );
}
