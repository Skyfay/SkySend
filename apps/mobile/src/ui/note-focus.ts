/** Puts the keyboard to a field of the note, also to one that is only about to be drawn. */
import { useEffect, type ComponentRef, type RefObject } from "react";
import type { TextInput } from "react-native";
import { createStore, useStore } from "@/lib/store";

export type Input = ComponentRef<typeof TextInput>;

interface Wanted {
  block: number;
  /** Which of the fields, in a block that has several. */
  entry: number;
}

const wanted = createStore<Wanted | null>(null);

/** A sheet that closes gives the keyboard back to what had it before, so the field waits for it. */
const SHEET_MS = 450;

let waiting: ReturnType<typeof setTimeout> | undefined;

export function focusField(block: number, entry = 0, afterSheet = false): void {
  clearTimeout(waiting);
  if (!afterSheet) wanted.set({ block, entry });
  else waiting = setTimeout(() => wanted.set({ block, entry }), SHEET_MS);
}

/** Nobody is waiting for a field any more, since the page is gone or the keyboard should be. */
export function forgetFocus(): void {
  clearTimeout(waiting);
  wanted.set(null);
}

export function useFieldFocus(input: RefObject<Input | null>, block: number, entry = 0): void {
  const now = useStore(wanted);
  const mine = now?.block === block && now.entry === entry;
  useEffect(() => {
    if (!mine || !input.current) return;
    input.current.focus();
    wanted.set(null);
  }, [mine, input]);
}
