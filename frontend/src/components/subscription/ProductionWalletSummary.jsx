import { Link } from "react-router-dom";
import { request } from "../../api/client.js";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { walletAmount } from "../../pages/walletMoney.js";
import { formatDateTime } from "../../lib/i18n.js";

export default function ProductionWalletSummary({ locale, collapsed = false }) {
  const summary = useAsyncData(signal => request("/wallet/summary", { signal }), []);
  const wallet = summary.data;
  if (!wallet?.enabled) return null;
  const ar = locale === "ar";
  const content = (
    <section className="subscription-saved-banner" aria-label={ar ? "المحفظة" : "Wallet"}>
      <div>
        <h2>{ar ? "محفظتي" : "My wallet"}</h2>
        <p>{wallet.wallet_exists && wallet.balance_millimes !== null
          ? walletAmount(wallet.balance_millimes, ar)
          : ar ? "لم تُفتح محفظة مالية لهذا الحساب بعد." : "No financial wallet has been opened for this account."}</p>
        <p>{wallet.read_only ? (ar ? "عرض فقط. استخدم طرق الدفع الحالية للاشتراك." : "Read only. Continue using the existing subscription payment methods.") : (ar ? "رصيدك المالي في Lock-in." : "Your Lock-in wallet balance.")}</p>
        {wallet.transactions_enabled && import.meta.env.VITE_WALLET_LIVE === "true" && <Link className="btn btn-soft" to="/wallet">{ar ? "فتح المحفظة" : "Open wallet"}</Link>}
        {wallet.frozen && <p>{ar ? "المحفظة مجمّدة" : "Wallet frozen"}</p>}
        {wallet.entries.length > 0 && <details>
          <summary>{ar ? "سجل المعاملات" : "Transaction history"}</summary>
          {wallet.entries.map(entry => <p key={entry.id}>
            <span dir="ltr">{entry.direction === "credit" ? "+" : "−"}{walletAmount(entry.amount_millimes, ar)}</span>
            {" · "}{formatDateTime(entry.created_at)}
          </p>)}
        </details>}
      </div>
      <button className="btn btn-soft" type="button" disabled={summary.refreshing} onClick={summary.reload}>
        {ar ? "تحديث" : "Refresh"}
      </button>
    </section>
  );
  return collapsed ? <details className="subscription-secondary subscription-wallet-disclosure">
    <summary>{ar ? "المحفظة" : "Wallet"}</summary>
    {content}
  </details> : content;
}
