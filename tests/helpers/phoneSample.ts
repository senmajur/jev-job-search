/** A made-up picture for the phone. Nobody in it is real. */
import { writeFileSync } from "node:fs";
import type { Paper, PhoneState } from "../../src/phone/state.js";

/** A small one-page PDF, written by hand. */
export function samplePdf(words: string): Buffer {
  const draw = `BT /F1 20 Tf 60 720 Td (${words}) Tj ET`;
  const parts = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n";
  const at = parts.map((p, i) => {
    const here = out.length;
    out += `${i + 1} 0 obj\n${p}\nendobj\n`;
    return here;
  });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const oscar = (id: string, company: string, title: string, deadline: string) => ({ id, company, title, number: "100001", board: "Engineering co-op", deadline, score: 0.82, how: "OscarPlus", needs: ["Resume", "Cover Letter"], website: "", extra: "Apply through OSCARplus only.", resume: true, cover: true, coverWanted: true, sendable: true, average: false });

export function sample(pdf: string): { state: PhoneState; papers: Paper[] } {
  writeFileSync(pdf, samplePdf("A made-up resume"));
  const ids = ["00000000000000a1", "00000000000000a2"];
  return {
    papers: ids.flatMap((id) => ["resume", "cover"].map((kind) => ({ slot: `doc:${id}:${kind}`, mark: `mark-${kind}`, file: pdf }))),
    state: {
      at: Date.now(),
      next: new Date(Date.now() + 3 * 3600_000).toISOString(),
      running: false,
      totals: { applied: 12, appliedToday: 2, queued: 7 },
      papers: Object.fromEntries(ids.map((id) => [id, "mark-resume-mark-cover"])),
      needs: {
        oscar: [oscar(ids[0]!, "Umbrella", "Software Developer Co-op", "2027-01-08"), oscar(ids[1]!, "Initech", "AI Tools Intern", "2027-01-15")],
        oscarProblems: [],
        waiting: [{ id: "w1", company: "Globex", title: "Software Intern", todo: "type the code the board emailed you, then click Submit", reason: "the board emailed you a code", mail: null, open: true }],
        questions: [{ id: "q1", company: "Acme", title: "Backend Intern", link: "https://jobs.example.com/acme/1", reason: "", items: [{ question: "Which team interests you most?", kind: "ask", options: ["Payments", "Platform"], canRemember: true, note: "" }, { question: "Why Acme?", kind: "ask", options: [], canRemember: true, note: "" }] }],
        unconfirmed: [{ id: "u1", company: "Hooli", title: "Platform Intern", link: "https://jobs.example.com/hooli/1" }],
        mail: [{ id: "m1", from: "jobs@example.com", subject: "Next steps", on: "2027-01-01", kind: "interview", why: "It names no application.", jobs: [{ id: "s1", company: "Stark", title: "SWE Intern" }] }],
      },
      sent: [
        { id: "s1", company: "Stark", role: "SWE Intern", on: "2027-01-01", board: "greenhouse", response: "", link: "https://jobs.example.com/stark/1" },
        { id: "s2", company: "Wayne", role: "Full Stack Intern", on: "2026-12-30", board: "lever", response: "interview", link: "https://jobs.example.com/wayne/1" },
      ],
    },
  };
}
