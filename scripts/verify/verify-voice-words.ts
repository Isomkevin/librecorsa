/** Local speech recognition's racing-word fixes (src/lib/ai/speech/racing-words.ts): what small models mishear */
import { racingWords } from "../../src/lib/ai/speech/racing-words";

let failed = 0;
const check = (heard: string, want: string) => {
  const got = racingWords(heard);
  if (got !== want) failed++;
  console.log(`  ${got === want ? "ok  " : "FAIL"} ${JSON.stringify(heard)} → ${JSON.stringify(got)}`);
};
check("Should I box this lamp?", "Should I box this lap?");
check("How many lamps to go?", "How many laps to go?");
check("Pit this lab", "Pit this lap");
check("How are my tires holding up?", "How are my tyres holding up?");
check("Is D R S on?", "Is DRS on?");
check("Is the safety cart out?", "Is the safety car out?");
check("What's the gap to the car ahead?", "What's the gap to the car ahead?");
check("Turn on the desk lamp", "Turn on the desk lamp");
console.log(failed ? `verify-voice-words: ${failed} failed` : "verify-voice-words: all checks passed.");
process.exit(failed ? 1 : 0);
