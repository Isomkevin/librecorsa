/**
 * Small speech models mishear racing words as everyday ones ("box this lamp"). This puts back the racing word where
 * the everyday one makes no sense on the radio. Only whole words, only these: everything else is left as heard.
 */
const FIXES: [RegExp, string][] = [
  [/\b(this|next|last|that|the|a|one|two|three|final)\s+lamp\b/gi, "$1 lap"],
  [/\blamps\b/gi, "laps"],
  [/\b(box|pit)\s+(?:this|the)\s+lab\b/gi, "$1 this lap"],
  [/\b(this|next|last|final)\s+lab\b/gi, "$1 lap"],
  [/\bpit\s*stop\b/gi, "pit stop"],
  [/\bboxed\s+box\b/gi, "box box"],
  [/\b(the|my)\s+tiers\b/gi, "$1 tyres"],
  [/\btires\b/gi, "tyres"],
  [/\bd\.?\s?r\.?\s?s\.?\b/gi, "DRS"],
  [/\bsafety\s+cart?\b/gi, "safety car"],
];

export function racingWords(text: string): string {
  let out = text.trim();
  for (const [re, to] of FIXES) out = out.replace(re, to as string);
  return out.replace(/\s+/g, " ").trim();
}
