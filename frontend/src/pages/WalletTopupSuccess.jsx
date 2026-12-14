import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { animate } from "motion";
import { motion, useReducedMotion } from "motion/react";
import { acquireBodyScrollLock } from "../lib/bodyScrollLock.js";
import { motionTokens } from "../lib/motionPolicy.js";
import { EXPRESSIVE_MOTION } from "../lib/motionVariant.js";
import { walletAmount } from "./walletMoney.js";

const particles = [[-43, -24], [0, -51], [40, -29], [51, 12], [28, 44], [-24, 46], [-53, 16]];

export default function WalletTopupSuccess({ ar, direction, amount, balance, onContinue }) {
  const dialog = useRef(null);
  const vibrated = useRef(false);
  const heading = useId();
  const reduceMotion = useReducedMotion();
  const expressive = EXPRESSIVE_MOTION && !reduceMotion;
  const finalBalance = BigInt(balance);
  const credit = BigInt(amount);
  const startBalance = finalBalance >= credit ? finalBalance - credit : 0n;
  const [display, setDisplay] = useState(startBalance);

  useEffect(() => {
    const element = dialog.current;
    const previousFocus = document.activeElement;
    element.showModal();
    const release = acquireBodyScrollLock();
    return () => {
      element.close();
      release();
      if (previousFocus instanceof HTMLElement) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    if (!expressive) return;
    if (!vibrated.current) {
      vibrated.current = true;
      navigator.vibrate?.(12);
    }
    const animation = animate(0, 1000, {
      duration: motionTokens.celebration / 1000,
      ease: "easeOut",
      onUpdate: frame => setDisplay(startBalance + (finalBalance - startBalance) * BigInt(Math.round(frame)) / 1000n),
    });
    return () => animation.stop();
  }, [expressive, finalBalance, startBalance]);

  const balanceLabel = ar ? "رصيدك الجديد: " : "New balance: ";
  return createPortal(<dialog ref={dialog} className="wallet-success" dir={direction} aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); onContinue(); }}>
    <motion.div className="wallet-success-body" initial={expressive ? { opacity: 0, scale: 0.96 } : false}
      animate={{ opacity: 1, scale: 1 }} transition={expressive ? motionTokens.expressive : { duration: 0 }}>
      <div className="wallet-success-medal" aria-hidden="true">
        {expressive && particles.map(([x, y]) => <motion.span className="wallet-success-particle" key={x}
          initial={{ x: 0, y: 0, opacity: 0, scale: 0.4 }} animate={{ x, y, opacity: [0, 0.9, 0], scale: [0.4, 1, 0.7] }}
          transition={{ duration: 0.48, ease: "easeOut" }} />)}
        <svg width="38" height="38" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <motion.path d="m5 12 4.5 4.5L19 7" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
            initial={expressive ? { pathLength: 0 } : false} animate={{ pathLength: 1 }} transition={{ duration: expressive ? 0.27 : 0 }} />
        </svg>
      </div>
      <h2 id={heading}>{ar ? "تم شحن محفظتك بنجاح!" : "Wallet topped up successfully!"}</h2>
      <p>{ar ? "خطوة أقرب إلى هدفك الدراسي." : "One step closer to your academic goals."}</p>
      <strong className="wallet-success-amount"><bdi>+{walletAmount(amount, ar)}</bdi></strong>
      <p className="wallet-success-balance" aria-hidden="true">{balanceLabel}<bdi>{walletAmount(expressive ? display : balance, ar)}</bdi></p>
      <p className="visually-hidden">{balanceLabel}<bdi>{walletAmount(balance, ar)}</bdi></p>
      <button className="btn btn-primary" type="button" onClick={onContinue}>{ar ? "متابعة" : "Continue"}</button>
    </motion.div>
  </dialog>, document.body);
}
