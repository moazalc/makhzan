import { prisma } from "@/lib/prisma";
import { Banner } from "@/components/ui/banner";

// Books 3a, plan Decision 14: while the journal mode is OFF nothing posts, so
// the books screens are empty for a reason the reader should be told.
export async function JournalModeNote({ text }: { text: string }) {
  const s = await prisma.appSettings.findUnique({ where: { id: "app" }, select: { journalMode: true } });
  if ((s?.journalMode ?? "OFF") !== "OFF") return null;
  return <Banner tone="info">{text}</Banner>;
}
