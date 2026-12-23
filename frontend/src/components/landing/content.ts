/**
 * Chapter copy for the landing story. Every stat describes the documents actually printed on the
 * sheets in the scene (all fictional), so nothing here claims usage numbers we don't have.
 */
export interface ChapterCopy {
  label: string;
  heading: string;
  body: string;
  stat: { value: string; caption: string };
}

export const COPY: ChapterCopy[] = [
  {
    label: "The archive",
    heading: "A desk, a lamp, a folio.",
    body: "Annual reports, contracts and question papers. DocuMind reads them so you can ask what they say, and shows you the page behind every answer.",
    stat: { value: "6", caption: "Documents on this desk" },
  },
  {
    label: "Ask",
    heading: "Ask in plain words.",
    body: "Every answer arrives with the page, the line and the figure it came from. If it isn't in the documents, it says so.",
    stat: { value: "p. 84", caption: "Where ₹500 cr was read" },
  },
  {
    label: "Compare",
    heading: "What changed between drafts.",
    body: "Two versions of the Kestrel agreement, line against line. Payment moved from 30 to 45 days; a suspension right quietly disappeared.",
    stat: { value: "2 · 1", caption: "Clauses changed · removed" },
  },
  {
    label: "Verify",
    heading: "Contradiction caught.",
    body: "The MD's letter says revenue crossed ₹550 crore. The audited statement says ₹500 crore. You hear about it before your auditor does.",
    stat: { value: "₹50 cr", caption: "Gap · p. 3 against p. 84" },
  },
  {
    label: "Analyse",
    heading: "Numbers stand up off the page.",
    body: "Tables become charts you can question. Every bar keeps the page and line it was read from, so a chart is never just a picture.",
    stat: { value: "8.4%", caption: "Revenue CAGR, FY21–FY25" },
  },
  {
    label: "Simulate",
    heading: "Change one assumption.",
    body: "Move the growth rate and watch the year re-grow. Every projection is labelled with what it assumed — computed, not guessed.",
    stat: { value: "", caption: "FY26 revenue, projected" },
  },
  {
    label: "Assess",
    heading: "A paper worth sitting.",
    body: "Turn what you've read into questions with marks, each one pinned to the page where its answer lives.",
    stat: { value: "25", caption: "Marks · 5 questions" },
  },
  {
    label: "Begin",
    heading: "Your archive is waiting.",
    body: "Bring a document. The lamp's on.",
    stat: { value: "", caption: "" },
  },
];
