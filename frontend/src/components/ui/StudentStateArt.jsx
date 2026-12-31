import "./student-states.css";

// Decorative, original inline artwork. No external requests or asset dependency.
export function StudentStateArt({ kind = "error" }) {
  const route = kind === "missing";
  const wifi = kind === "offline";
  const empty = kind === "empty";
  const update = kind === "update";
  return <svg className="student-state-art" width="144" height="112" viewBox="0 0 144 112" fill="none" aria-hidden="true" focusable="false">
    <path d="M18 94h108" stroke="currentColor" strokeOpacity=".13" strokeWidth="5" strokeLinecap="round"/>
    <rect x="27" y="15" width="87" height="76" rx="14" transform="rotate(-8 27 15)" fill="#b6d1fc" stroke="#a0bdf0"/>
    <rect x="28" y="12" width="88" height="78" rx="13" fill="#e5efff" stroke="#b3c9ef"/>
    <path d="M28 27a13 13 0 0 1 13-15h62a13 13 0 0 1 13 13v9H28z" fill="#adc9f7"/>
    <circle cx="40" cy="23" r="2.6" fill="#4474c3"/><circle cx="49" cy="23" r="2.6" fill="#618ed5"/>
    <path d="M42 45h29M42 53h22M42 61h18" stroke="#9ab6e4" strokeWidth="4" strokeLinecap="round"/>
    <rect x="78" y="50" width="51" height="49" rx="15" fill="#1f60c8" stroke="#1c51ae" strokeWidth="1.5"/>
    <rect x="78" y="46" width="51" height="49" rx="15" fill="#397ce5"/>
    {route ? <><circle cx="101" cy="67" r="9" stroke="white" strokeWidth="3.5"/><path d="m108 74 7 7" stroke="white" strokeWidth="3.5" strokeLinecap="round"/></>
      : wifi ? <><path d="M90 65c8-7 19-7 27 0M95 71c5-4 12-4 17 0M100 77c2-2 5-2 7 0" stroke="white" strokeWidth="3" strokeLinecap="round"/><path d="m91 56 25 28" stroke="#fff" strokeWidth="3.2" strokeLinecap="round"/></>
      : empty ? <path d="M90 66h9l4 5h9v10H90z" stroke="white" strokeWidth="3" strokeLinejoin="round"/>
      : update ? <path d="M104 81V58m-9 9 9-9 9 9" stroke="white" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"/>
      : <><path d="M104 59v13" stroke="white" strokeWidth="4" strokeLinecap="round"/><circle cx="104" cy="80" r="2.6" fill="white"/></>}
  </svg>;
}
