import { useRouter } from "expo-router";
import { Page } from "@/ui";
import { ServerChoice } from "@/ui/server-choice";

/** Another server, while the app runs. */
export default function Server() {
  const router = useRouter();
  return (
    <Page>
      <ServerChoice onChosen={() => router.back()} />
    </Page>
  );
}
