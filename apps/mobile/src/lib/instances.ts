import { z } from "zod";
import { withTimeout } from "./bytes";
import { createStore } from "./store";

/** The list of public instances, the same the website and the CLI show. */
const INSTANCES_URL = "https://instances.skysend.app/";

/** A limit that nobody knows is left out. */
const limit = z.number().nonnegative().optional().catch(undefined);

const instanceSchema = z.object({
  name: z.string().min(1).max(100),
  url: z
    .string()
    .url()
    .refine((value) => value.startsWith("https://"))
    // Like the address of a chosen server, so both compare.
    .transform((value) => new URL(value).origin),
  country: z.string().max(60).optional().catch(undefined),
  /** The flag of the country as an emoji. */
  flag: z
    .string()
    .regex(/^[\u{1F1E6}-\u{1F1FF}]{2}$/u)
    .optional()
    .catch(undefined),
  online: z.boolean().catch(false),
  /** Where the operator answers. */
  contact: z
    .object({ url: z.string().regex(/^https:\/\//) })
    .optional()
    .catch(undefined),
  version: z.string().min(1).max(64).optional().catch(undefined),
  /** Empty for a server that did not answer the list, so it says nothing then. */
  enabledServices: z.array(z.string()).min(1).optional().catch(undefined),
  fileMaxSize: limit,
  fileMaxFilesPerUpload: limit,
  fileMaxExpiry: limit,
  fileMaxDownloads: limit,
  fileUploadQuotaBytes: limit,
  fileUploadQuotaWindow: limit,
  noteMaxSize: limit,
  noteMaxExpiry: limit,
  /** The most of the numbers it offers. Whether it also offers no limit at all is not in there. */
  noteMaxViews: limit,
});
export type PublicInstance = z.infer<typeof instanceSchema>;

/** Whether SkySend itself runs a server. The website decides it the same way. */
export function isOfficial(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "skysend.app" || host.endsWith(".skysend.app");
  } catch {
    return false;
  }
}

const listSchema = z.object({ instances: z.array(z.unknown()) });

/** The public instances, also the ones that are down. An entry that does not parse is left out. */
export async function fetchPublicInstances(): Promise<PublicInstance[]> {
  const res = await fetch(INSTANCES_URL);
  if (!res.ok) throw new Error(`The list of servers answered with ${res.status}`);
  const { instances } = listSchema.parse(await res.json());
  return instances.flatMap((entry) => {
    const parsed = instanceSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

/** The list for the pages that offer a server. Null until it was there once. */
export const instances = createStore<PublicInstance[] | "failed" | null>(null);

export async function loadInstances(): Promise<void> {
  try {
    instances.set(await withTimeout(fetchPublicInstances()));
  } catch {
    // What was there before is better than nothing.
    if (!Array.isArray(instances.get())) instances.set("failed");
  }
}
