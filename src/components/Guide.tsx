import type { Eyes, Hand, Mouth } from "../tour/guide";
import { ARM } from "../tour/guide";

// The tour's guide, drawn as a puppet: head and torso are cut from the picture (public/tour), and the arms, hands, legs and
// faces are redrawn in its colours, so each can move. tour/guide.ts poses it. These colours belong to the artwork, not the theme.
const INK = "#33283a";
const SKIN = "#ead3b4";
const line = { stroke: INK, strokeWidth: 2.4, strokeLinejoin: "round", strokeLinecap: "round" } as const;
const skin = { fill: SKIN, ...line };
const crease = { fill: "none", ...line, strokeWidth: 1.8 };

/** Each hand starts at the wrist and reaches left. */
const FIST = "M4,-8C-6,-14-23,-14-27,-6C-30,1-28,10-20,12C-11,14-4,11 4,8Z";
const HANDS: Record<Hand, React.ReactNode> = {
  palm: (
    <>
      <path {...skin} d="M4,-8C-4,-10-8,-13-12,-22C-14,-26-20,-24-18,-18C-17,-14-16,-12-17,-11C-27,-13-38,-14-42,-10C-44,-7-40,-5-36,-5C-41,-4-45,-2-44,1C-42,4-37,3-33,3C-27,10-10,12 4,8Z" />
      <path {...crease} d="M-36,-5L-24,-4M-33,3L-24,1" />
    </>
  ),
  index: (
    <>
      <path {...skin} d="M4,-8C-5,-12-12,-12-19,-11L-42,-10C-48,-10-48,-2-42,-2L-27,-1C-30,3-28,11-21,12C-11,14-4,11 4,8Z" />
      <path {...crease} d="M-27,-1L-17,0M-26,5L-17,5M-15,-4C-11,-2-11,3-14,6" />
    </>
  ),
  fist: (
    <>
      <path {...skin} d={FIST} />
      <path {...crease} d="M-28,-2L-18,-2M-28,4L-18,4M-14,-6C-9,-3-9,3-13,7" />
    </>
  ),
  pen: (
    <>
      <g transform="translate(-16 0) rotate(-24.3)">
        <path d="M-50,-5.5H40V5.5H-50L-68,0Z" fill="var(--color-pen)" {...line} />
        <path d="M-50,-5.5L-68,0L-50,5.5Z" fill="var(--color-sheet)" {...line} />
      </g>
      <path {...skin} d={FIST} />
      <path {...crease} d="M-28,-2L-18,-2M-28,4L-18,4M-14,-6C-9,-3-9,3-13,7" />
    </>
  ),
  pole: (
    <>
      <path d="M-257,-5H34V5H-257L-275,0Z" fill="var(--color-pen)" {...line} />
      <path d="M-257,-5L-275,0L-257,5Z" fill="var(--color-sheet)" {...line} />
      <path {...skin} d={FIST} />
      <path {...crease} d="M-28,-2L-18,-2M-28,4L-18,4M-14,-6C-9,-3-9,3-13,7" />
    </>
  ),
  pinch: (
    <>
      <path {...skin} d="M-8,-9L-17,-27C-20,-32-26,-29-24,-24L-19,-8ZM-13,-9L-29,-22C-33,-26-38,-21-34,-17L-21,-5Z" />
      <path {...skin} d="M4,-8C-6,-12-16,-13-23,-10L-37,-2C-41,1-38,5-34,4L-24,1L-34,3C-38,5-36,9-32,9C-22,12-8,12 4,8Z" />
    </>
  ),
  thumb: (
    <>
      <path {...skin} d="M-8,-8C-7,-16-10,-22-10,-28C-10,-34-19,-34-20,-28C-21,-20-21,-14-23,-8Z" />
      <path {...skin} d={FIST} />
      <path {...crease} d="M-28,-2L-16,-2M-28,4L-16,4" />
    </>
  ),
};

/** Drawn from the shoulder, reaching left; the other arm is the same one mirrored. */
function Arm({ children }: { children: React.ReactNode }) {
  return (
    <>
      <path {...skin} d={`M-22,-10C-44,-11-68,-9-${ARM + 2},-7V7C-68,10-44,12-22,11Z`} />
      <g transform={`translate(${-ARM} 0) scale(1.2)`}>{children}</g>
      <path d="M8,-15C-6,-20-20,-18-29,-15C-32,-5-32,6-29,16C-18,20-4,19 8,15Z" fill="#cbc2e8" {...line} />
      <path d="M-24,-15C-27,-5-27,6-24,16" fill="none" stroke="#fff" strokeWidth="4" />
      <path d="M-20,-15.500C-23,-5-23,6-20,16.500" fill="none" stroke="#7a66c0" strokeWidth="2" />
    </>
  );
}

/** Skin over the printed eyes, up to the fringe, then the lids. */
const LEFT_LID = "M86,231C92,226 103,223 113,223L125,227L129,239L128,251L102,254L95,252Z";
const RIGHT_LID = "M172,246C177,236 187,229 199,229L204,239L210,239L213,234L225,240L224,248L214,259L184,256Z";
const lash = { fill: "none", stroke: "#3a2028", strokeWidth: 4.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;
const EYES: Record<Exclude<Eyes, "open">, React.ReactNode> = {
  shut: (
    <>
      <path d={LEFT_LID} fill={SKIN} /><path d={RIGHT_LID} fill={SKIN} />
      <path {...lash} d="M92,245C99,234 117,234 124,245M178,250C185,239 205,239 213,250" />
    </>
  ),
  wink: (
    <>
      <path d={RIGHT_LID} fill={SKIN} />
      <path {...lash} d="M178,250C185,239 205,239 213,250" />
    </>
  ),
  strain: (
    <>
      <path d={LEFT_LID} fill={SKIN} /><path d={RIGHT_LID} fill={SKIN} />
      <path {...lash} d="M97,233L118,242L97,250M208,237L187,246L208,254" />
    </>
  ),
};
const MOUTHS: Record<Exclude<Mouth, "flat">, React.ReactNode> = {
  smile: <path d="M139,277C145,287 161,287 167,277" fill="none" stroke="#8a3a36" strokeWidth="3" strokeLinecap="round" />,
  oh: <ellipse cx="153" cy="282" rx="6" ry="7.500" fill="#a8423f" stroke="#6e2a2c" strokeWidth="2" />,
};

export function Guide() {
  return (
    <svg className="tour-guide" width="1" height="1">
      {/* A cut paper edge, so she reads on the pad, the panels and the cards in both modes. */}
      <filter id="guide-edge" x="-20%" y="-20%" width="140%" height="140%">
        <feMorphology in="SourceAlpha" operator="dilate" radius="1.500" result="wide" />
        <feFlood className="tour-guide-edge" />
        <feComposite in2="wide" operator="in" />
        <feMerge><feMergeNode /><feMergeNode in="SourceGraphic" /></feMerge>
      </filter>
      <g filter="url(#guide-edge)">
        <g data-part="body">
          <g data-part="legs">
            {[124, 168].map((x) => (
              <g key={x} transform={`translate(${x} 0)`}>
                <path d="M-11,420H11L9,466H-9Z" fill="#fbfaff" {...line} />
                <path d="M-10,462C-15,466-18,472-16,479H12C13,472 12,466 9,462Z" fill="#6b3a2a" {...line} />
              </g>
            ))}
          </g>
          <image href="/tour/torso.webp" x="60" y="294" width="172" height="144" />
          <g data-part="off"><Arm>{HANDS.fist}</Arm></g>
          <g data-part="head">
            <image href="/tour/head.webp" x="16" y="18" width="268" height="332" />
            {Object.entries(EYES).map(([k, art]) => <g key={k} data-eyes={k} style={{ display: "none" }}>{art}</g>)}
            {Object.entries(MOUTHS).map(([k, art]) => (
              <g key={k} data-mouth={k} style={{ display: "none" }}><ellipse cx="153" cy="282" rx="18" ry="8" fill={SKIN} />{art}</g>
            ))}
          </g>
          <g data-part="lead">
            <Arm>{Object.entries(HANDS).map(([k, art]) => <g key={k} data-hand={k} style={{ display: "none" }}>{art}</g>)}</Arm>
          </g>
        </g>
      </g>
    </svg>
  );
}
