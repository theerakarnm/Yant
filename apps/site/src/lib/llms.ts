import { copy } from "../content/copy";
import { seo } from "../content/seo";

export const LLMS_FACT_IDS = ["F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10"] as const;
export type LlmsFact = (typeof LLMS_FACT_IDS)[number];

export interface LlmsLine {
  facts: LlmsFact[];
  text: string;
}

const PLACEHOLDER = /\[[^\]]*\]/;

export function buildLlmsLines(siteUrl: string): LlmsLine[] {
  const url = new URL("/", siteUrl).toString();
  const full = new URL("/llms-full.txt", siteUrl).toString();
  const chips = copy.act4.cp1.chips.join(", ");
  return [
    { facts: ["F1"], text: `# ${copy.header.logoAlt}` },
    { facts: ["F1", "F2"], text: `> ${seo.llmsSummary}` },
    { facts: ["F2"], text: `> ${copy.meta.title}` },
    { facts: ["F3"], text: `## Problems it looks for` },
    ...copy.act2.cards.map((card): LlmsLine => ({ facts: ["F3"], text: `- ${card.text}` })),
    { facts: ["F4"], text: `## How the scan works` },
    { facts: ["F5"], text: `- ${seo.llmsSandbox} ${copy.act4.sandboxLabel}` },
    { facts: ["F4"], text: `- ${seo.llmsCheckpoint1} ${copy.act4.cp1.title} (${chips})` },
    {
      facts: ["F4"],
      text: `- ${seo.llmsCheckpoint2} ${copy.act4.cp2.title} (${copy.act4.cp2.chip}): ${copy.act4.cp2.desc}`,
    },
    { facts: ["F6"], text: `- ${seo.llmsAfterJob} ${copy.act4.deleteLine}` },
    { facts: ["F9"], text: `## ${seo.llmsReportHeading}` },
    { facts: ["F9"], text: `- ${copy.act5.title}. ${copy.act5.sampleChip}: ${seo.llmsSampleNote}` },
    { facts: ["F10"], text: `- ${copy.act5.caption}` },
    { facts: ["F7"], text: `## ${seo.llmsFreeHeading}` },
    { facts: ["F7"], text: `- ${copy.act6.title}. ${copy.act6.cta}. ${copy.act6.badges[0]}.` },
    { facts: ["F1"], text: `## ${seo.llmsPageHeading}` },
    { facts: ["F1"], text: `- [${copy.header.logoAlt}](${url}): ${seo.llmsPageNote}` },
    { facts: ["F1"], text: `## Optional` },
    { facts: ["F1"], text: `- [${seo.llmsFullLabel}](${full}): ${seo.llmsFullNote}` },
  ];
}

export function buildLlmsTxt(siteUrl: string, deployEnv: string): string {
  if (deployEnv !== "production") return "";
  return `${buildLlmsLines(siteUrl)
    .map((l) => l.text)
    .join("\n")}\n`;
}

function usable(s: string): boolean {
  return !PLACEHOLDER.test(s) && !s.startsWith("mailto:") && !s.startsWith("#");
}

export function buildLlmsFull(siteUrl: string, deployEnv: string): string {
  if (deployEnv !== "production") return "";
  const a2 = copy.act2;
  const a3 = copy.act3;
  const a4 = copy.act4;
  const a5 = copy.act5;
  const a6 = copy.act6;
  const out: string[] = [`# ${copy.header.logoAlt}`, "", `> ${copy.meta.title}`, ""];
  const section = (heading: string, lines: (string | null | undefined)[]) => {
    out.push(`## ${heading}`, "");
    for (const line of lines) if (line && usable(line)) out.push(line);
    out.push("");
  };
  const code = (c: { file: string; lines: { text: string }[] }) => [c.file, ...c.lines.map((l) => l.text)];
  section(`ACT 02`, [
    a2.kicker,
    a2.title,
    a2.back,
    ...code(a2.code1),
    ...code(a2.code2),
    ...a2.cards.flatMap((c) => [c.num, c.text]),
  ]);
  section(`ACT 03`, [
    a3.kicker,
    a3.title,
    `${a3.stat1.sr} (illustrative)`,
    a3.stat1.caption,
    a3.stat2.value,
    a3.stat2.caption,
    a3.stat3.value,
    a3.stat3.caption,
    a3.stat4.value,
    a3.stat4.caption,
    copy.shared.sourceLine,
  ]);
  section(`ACT 04`, [
    a4.kicker,
    a4.title,
    a4.sandboxLabel,
    a4.zip,
    a4.cp1.kicker,
    a4.cp1.title,
    ...a4.cp1.chips,
    a4.cp2.kicker,
    a4.cp2.title,
    a4.cp2.chip,
    a4.cp2.desc,
    a4.pdf,
    a4.deleteLine,
  ]);
  section(`ACT 05`, [
    a5.kicker,
    a5.title,
    `${a5.legend.join(" / ")} (illustrative sample scores)`,
    a5.sampleChip,
    a5.exec,
    a5.reportTitle,
    `${a5.gauge.join(" / ")} (illustrative)`,
    a5.scoreLabel,
    a5.risksTitle,
    ...a5.risks.flatMap((r) => [r.level, r.text]),
    `${a5.next.label}${a5.next.text}`,
    a5.caption,
  ]);
  section(`ACT 06`, [
    a6.kicker,
    a6.title,
    a6.drop.emptyTitle,
    a6.drop.emptySub,
    a6.drop.zipChip,
    a6.drop.selectedHint,
    a6.drop.error,
    a6.drop.success,
    a6.cta,
    ...a6.badges,
  ]);
  const url = new URL("/", siteUrl).toString();
  section("Page", [`- [${copy.header.logoAlt}](${url})`]);
  return `${out.join("\n").trim()}\n`;
}
