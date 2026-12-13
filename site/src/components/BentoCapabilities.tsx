import { Languages, ListTree, MessageSquare, Radar, Wrench, Zap } from "lucide-react";
import type { SiteCopy } from "../i18n/siteCopy";

interface BentoCapabilitiesProps {
  copy: SiteCopy;
}

const ICONS = [Radar, Zap, ListTree, MessageSquare, Languages, Wrench] as const;
const SPANS = ["7", "5", "4", "4", "4", "12"] as const;
const BAR_HEIGHTS: readonly (readonly number[])[] = [
  [34, 62, 45, 78, 56, 88, 60, 72],
  [42, 70, 88, 54, 76, 92, 64, 80],
  [58, 36, 74, 50, 84, 62, 90, 68],
  [48, 66, 40, 78, 58, 86, 52, 72],
  [30, 52, 68, 44, 80, 60, 74, 56],
  [40, 58, 72, 50, 84, 66, 76, 90, 54, 68],
];

export function BentoCapabilities({ copy }: BentoCapabilitiesProps): JSX.Element {
  return (
    <section className="ci-section" id="capabilities">
      <div className="ci-shell">
        <div className="ci-section-head">
          <span className="ci-eyebrow">{copy.bento.eyebrow}</span>
          <h2 className="ci-section-title">{copy.bento.title}</h2>
          <p className="ci-section-sub">{copy.bento.subtitle}</p>
        </div>
        <div className="ci-bento-grid">
          {copy.bento.items.map((item, index) => {
            const Icon = ICONS[index] ?? Radar;
            const heights = BAR_HEIGHTS[index] ?? BAR_HEIGHTS[0] ?? [];
            return (
              <article className="ci-bento-item" data-span={SPANS[index] ?? "4"} key={item.title}>
                <div className="ci-bento-head">
                  <span className="ci-bento-icon">
                    <Icon size={14} aria-hidden="true" />
                  </span>
                  <div>
                    <div className="ci-bento-tag">{item.tag}</div>
                    <h3>{item.title}</h3>
                  </div>
                </div>
                <p>{item.body}</p>
                <div className="ci-bento-visual" aria-hidden="true">
                  {heights.map((height, barIndex) => (
                    <span className="ci-bento-bar" key={`${item.tag}-${barIndex}`} style={{ height: `${height}%` }} />
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}