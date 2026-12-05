// Splits one Kyushu University Hospital regimen block (pdfplumber text) into
// reference fields. The source asks readers not to build regimens from the list,
// so every field stays tied to the original page and is never a prescription.
export type RegimenText = {
  interval: string;
  emetic: string;
  dosing: string[];
  remarks: string;
};

const component =
  /^(.+?)\s+([0-9][0-9.,]*\s*(?:AUC|mg|g|μg|mcg|mL|ml|単位|U|万単位|MU)\S*|AUC\s*[0-9][0-9.]*\S*)\s+(\S+)\s+(day.*)$/i;
// Page furniture that pdfplumber leaves inside a block.
const furniture = /^(免責事項|[0-9]+\/[0-9]+$|九州大学病院|。$)/;

export function parseRegimenText(text: string): RegimenText {
  const lines = text.split("\n").map((l) => l.trim());
  const head = lines[0] || "";
  const interval = head.match(/投与間隔\s*([0-9]+)/)?.[1] || "";
  const emetic = head.match(/催吐リスク\s*(\S+)/)?.[1] || "";
  const dosing: string[] = [];
  const remarks: string[] = [];
  let inRemarks = false;
  for (const line of lines.slice(1)) {
    if (!line) continue;
    if (furniture.test(line)) {
      if (line.startsWith("免責事項")) break;
      continue;
    }
    if (!inRemarks && line.startsWith("備考")) {
      inRemarks = true;
      const rest = line.slice(2).trim();
      if (rest) remarks.push(rest);
      continue;
    }
    if (inRemarks) {
      remarks.push(line);
      continue;
    }
    const m = line.match(component);
    if (m) dosing.push([m[1], m[2], m[3], m[4]].join(" · "));
    // A wrapped route or schedule continues the previous component.
    else if (dosing.length) dosing[dosing.length - 1] += line;
    else dosing.push(line);
  }
  return { interval, emetic, dosing, remarks: remarks.join("\n") };
}
