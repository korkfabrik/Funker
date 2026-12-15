// Text der Mail. Reiner Text, älteste Notiz zuerst. Texte und Zeitformat kommen von außen, damit das Modul ohne Browser testbar ist.
export function buildMail(notes, { title, footer, formatDateTime, formatDuration }) {
  const list = notes.filter((n) => n.text.trim()).sort((a, b) => a.startedAt - b.startedAt);
  const blocks = list.map((n) => `${formatDateTime(n.startedAt)} (${formatDuration(n.duration)})\n${n.text.trim()}`);
  const total = list.reduce((sum, n) => sum + n.duration, 0);
  return {
    title: title({ n: list.length }),
    message: `${blocks.join('\n\n')}\n\n${footer({ n: list.length, duration: formatDuration(total) })}`,
    count: list.length,
  };
}
