/** Lets a screen move the scroll view of its `Page`, like while something is dragged. */
import { useState } from "react";
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from "react-native";

interface View {
  scrollTo(to: { y: number; animated: boolean }): void;
  measureInWindow?(done: (x: number, y: number) => void): void;
}

export class Scroller {
  /** Where the scroll view starts in the window, and how high it is. */
  top = 0;
  height = 0;
  /** How far it is scrolled. */
  y = 0;
  private content = 0;
  private view: View | null = null;

  attach = (view: View | null) => {
    this.view = view;
  };
  measure = ({ nativeEvent }: LayoutChangeEvent) => {
    this.height = nativeEvent.layout.height;
    this.view?.measureInWindow?.((_, y) => {
      this.top = y;
    });
  };
  contentIs = (_: number, height: number) => {
    this.content = height;
  };
  scrolled = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    this.y = nativeEvent.contentOffset.y;
  };

  /** The farthest it goes. */
  get last(): number {
    return Math.max(0, this.content - this.height);
  }

  to(y: number, animated = false): void {
    this.y = Math.max(0, y);
    this.view?.scrollTo({ y: this.y, animated });
  }
}

export const useScroller = () => useState(() => new Scroller())[0];
