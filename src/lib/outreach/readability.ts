/** Plain-English readability for the composer: Flesch-Kincaid grade from word, sentence and syllable counts (heuristic, English only). */
const syllables = (w: string) => { const s = w.toLowerCase().replace(/[^a-z]/g, ""); if (!s) return 0; if (s.length <= 3) return 1; const m = s.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "").match(/[aeiouy]{1,2}/g); return Math.max(1, m?.length ?? 1); };
export function readability(text: string): { words: number; sentences: number; grade: number; label: "very easy" | "easy" | "okay" | "dense" } {
  const clean = text.replace(/\bhttps?:\/\/\S+/g, "x"); const words = clean.match(/[A-Za-z][A-Za-z'’-]*/g) ?? []; const sentences = Math.max(1, (clean.match(/[.!?]+(\s|$)/g) ?? []).length || 1);
  if (!words.length) return { words: 0, sentences: 0, grade: 0, label: "very easy" };
  const syl = words.reduce((a, w) => a + syllables(w), 0); const grade = Math.max(0, Math.round((0.39 * (words.length / sentences) + 11.8 * (syl / words.length) - 15.59) * 10) / 10);
  return { words: words.length, sentences, grade, label: grade <= 5 ? "very easy" : grade <= 8 ? "easy" : grade <= 11 ? "okay" : "dense" };
}
