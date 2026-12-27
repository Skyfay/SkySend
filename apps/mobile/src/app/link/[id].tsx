import { useLocalSearchParams } from "expo-router";
import { links } from "@/lib/links";
import { useStore } from "@/lib/store";
import { LinkSheet } from "@/ui/link-sheet";

/** A link of the list, or a note that was just sent. */
export default function Link() {
  const { id, fresh } = useLocalSearchParams<{ id: string; fresh?: string }>();
  const link = useStore(links).find((known) => known.id === id);
  return link ? <LinkSheet link={link} fresh={fresh !== undefined} /> : null;
}
