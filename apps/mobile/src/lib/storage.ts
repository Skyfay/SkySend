/** How much room the app takes on the device, without the app itself. */
import { Paths, type Directory } from "expo-file-system";
import { received } from "./received";

export interface Usage {
  /** What the list of downloads shows. */
  downloads: number;
  /** Copies of picked files, previews of videos and a transfer that runs. */
  temporary: number;
  /** The list of links and the settings. */
  own: number;
}

/** Zero when the system does not say, or clears the folder at this moment. */
function sizeOf(folder: Directory): number {
  try {
    return folder.size ?? 0;
  } catch {
    return 0;
  }
}

export function measureUsage(): Usage {
  const downloads = received.get().reduce((sum, { size }) => sum + size, 0);
  return {
    downloads,
    temporary: Math.max(0, sizeOf(Paths.cache) - downloads),
    own: sizeOf(Paths.document),
  };
}
