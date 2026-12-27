import { useLocalSearchParams, useRouter } from "expo-router";
import { received } from "@/lib/received";
import { useStore } from "@/lib/store";
import { DownloadSheet } from "@/ui/received";

/** One of the downloads. */
export default function Download() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const item = useStore(received).find((known) => known.id === id);
  return item ? <DownloadSheet item={item} onDeleted={() => router.back()} /> : null;
}
