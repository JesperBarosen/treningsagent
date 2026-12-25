import { Fragment, type ReactNode } from "react";
import { BigNumber } from "@/components/big-number";
import { answerLead, type AnswerLead } from "./answer-lead";
import { splitCitations, stripCitations } from "./citations";
import { plainRules } from "./rule-words";

// A tiny renderer for the subset of Markdown the agent writes: paragraphs,
// "-"/"*"/"1." lists, "#" headings and **bold**. It builds React elements
// (never raw HTML), so a reply can't inject markup.
//
// Citation markers ("[[bosquet-2007:c2]]", #171) become whatever `cite`
// renders, a chip in Coach. Without `cite` they are left out.

/** Renders the chip for one claim id. */
export type Cite = (claimId: string) => ReactNode;

function inline(text: string, cite?: Cite): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
      <strong key={i} className="font-semibold">
        {withCitations(part.slice(2, -2), cite)}
      </strong>
    ) : (
      <Fragment key={i}>{withCitations(part, cite)}</Fragment>
    ),
  );
}

function withCitations(text: string, cite?: Cite): ReactNode {
  if (!cite) return stripCitations(text);
  return splitCitations(text).map((p, i) =>
    "claim" in p ? <Fragment key={i}>{cite(p.claim)}</Fragment> : <Fragment key={i}>{p.text}</Fragment>,
  );
}

type Block =
  | { kind: "p"; lines: string[] }
  | { kind: "h"; text: string }
  | { kind: "ul" | "ol"; items: string[] };

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const last = blocks.at(-1);
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (!line.trim()) {
      blocks.push({ kind: "p", lines: [] }); // paragraph break; empty ones are dropped below
    } else if (heading) {
      blocks.push({ kind: "h", text: heading[1] });
    } else if (bullet || numbered) {
      const kind = bullet ? "ul" : "ol";
      const item = (bullet ?? numbered)![1];
      if (last?.kind === kind) last.items.push(item);
      else blocks.push({ kind, items: [item] });
    } else if (last?.kind === "p") {
      last.lines.push(line);
    } else {
      blocks.push({ kind: "p", lines: [line] });
    }
  }
  return blocks.filter((b) => b.kind !== "p" || b.lines.length > 0);
}

/** The first sentence, large (lib/answer-lead.ts). The same words in the same
 *  order as in normal text, and no heading: an answer is not a page. */
function Lead({ lead, cite }: { lead: AnswerLead; cite?: Cite }) {
  if (lead.kind === "sentence") {
    return (
      <p data-testid="answer-lead" data-large="" className="text-2xl font-light tracking-[-0.02em] [overflow-wrap:anywhere]">
        {withCitations(lead.text, cite)}
      </p>
    );
  }
  return (
    <div data-testid="answer-lead" className="-mt-1 -ml-1">
      {/* The whole answer is hidden by the eye already. */}
      <BigNumber value={lead.value} unit={lead.unit} sensitive={false} caption={<span className="block pl-1">{withCitations(lead.caption, cite)}</span>} />
    </div>
  );
}

export function Markdown({ text, cite, lead = false }: { text: string; cite?: Cite; /** Draw a number or a short sentence at the start large. */ lead?: boolean }) {
  // The coach may name a plan rule by its code; on the screen it is in words.
  const said = plainRules(text);
  const start = lead ? answerLead(said) : null;
  return (
    <div className={start ? "space-y-3" : "space-y-2"}>
      {start && <Lead lead={start} cite={cite} />}
      {parseBlocks(start ? start.rest : said).map((b, i) => {
        if (b.kind === "h") {
          return (
            <p key={i} className="font-display font-semibold">
              {inline(b.text.replace(/\*\*/g, ""), cite)}
            </p>
          );
        }
        if (b.kind === "p") {
          return (
            <p key={i}>
              {b.lines.map((l, j) => (
                <Fragment key={j}>
                  {j > 0 && <br />}
                  {inline(l, cite)}
                </Fragment>
              ))}
            </p>
          );
        }
        const List = b.kind;
        return (
          <List
            key={i}
            className={`space-y-1 pl-5 ${b.kind === "ul" ? "list-disc" : "list-decimal"} marker:text-ink-muted`}
          >
            {b.items.map((item, j) => (
              <li key={j}>{inline(item, cite)}</li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
