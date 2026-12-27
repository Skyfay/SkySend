/**
 * Keeps the app running while a transfer goes on and the app is not on the screen. The transfer
 * itself stays in JavaScript, so nothing about it changes and no part of a file is written to disk
 * for it. iOS 26 shows it as a running task of the system, Android as a notification.
 */
import { requireOptionalNativeModule, type NativeModule } from "expo";

export interface KeepRunningTexts {
  title: string;
  text: string;
  /** Android: the name of the kind of notification in the settings of the system. */
  channel: string;
  /** Android: the button that stops the transfer. iOS brings its own. */
  stop: string;
}

type Events = {
  /**
   * The system no longer keeps the app running. `byPerson` when someone pressed stop on Android,
   * iOS does not tell the two apart.
   */
  onEnd: (event: { byPerson: boolean }) => void;
};

declare class KeepRunningModule extends NativeModule<Events> {
  /** Whether it holds for a whole transfer. Before iOS 26 the app gets about half a minute. */
  readonly lasting: boolean;
  start(texts: KeepRunningTexts): Promise<void>;
  /** `part` from 0 to 1. */
  update(part: number, text: string): Promise<void>;
  /** Android shows `text` once more when the app is not on the screen. */
  stop(success: boolean, text: string | null): Promise<void>;
}

export default requireOptionalNativeModule<KeepRunningModule>("KeepRunning");
