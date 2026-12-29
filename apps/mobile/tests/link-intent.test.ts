import { beforeEach, describe, expect, it } from "vitest";
import { redirectSystemPath } from "@/app/+native-intent";
import { arrivedLink, linkFrom } from "@/lib/link-intent";

const LINK = "https://files.example.com:8443/file/abc-123#s3cret_-";
const fromPage = (link: string) => `skysend://open?link=${encodeURIComponent(link)}`;

describe("linkFrom", () => {
  it("takes a link the system opens the app with as it is", () => {
    expect(linkFrom("https://ch.skysend.app/note/x#key")).toBe("https://ch.skysend.app/note/x#key");
  });

  it("takes the link of any server from the button of its page", () => {
    expect(linkFrom(fromPage(LINK))).toBe(LINK);
    // With a slash and something else before the link.
    expect(linkFrom(`skysend://open/?a=1&link=${encodeURIComponent(LINK)}`)).toBe(LINK);
  });

  it("holds nothing where the link is missing or broken", () => {
    for (const address of ["skysend://open", "skysend://open?link=", "skysend://open?link=%E0"]) {
      expect(linkFrom(address), address).toBe("");
    }
  });

  it("leaves everything else alone", () => {
    for (const address of [
      "skysend://auth?code=1",
      "skysend://expo-sharing",
      "skysend://opened?link=x",
      "exp+skysend://expo-development-client/?url=http%3A%2F%2Flocalhost",
      "skysend:///",
      "/files",
    ]) {
      expect(linkFrom(address), address).toBeNull();
    }
  });
});

describe("redirectSystemPath", () => {
  beforeEach(() => arrivedLink.set(null));

  it("keeps a link out of the route", () => {
    for (const path of [fromPage(LINK), LINK]) {
      arrivedLink.set(null);
      expect(redirectSystemPath({ path, initial: true })).toBe("/");
      expect(redirectSystemPath({ path, initial: false })).toBeNull();
      expect(arrivedLink.get()).toBe(LINK);
    }
  });

  it("also a broken one, which the app then says", () => {
    expect(redirectSystemPath({ path: "skysend://open?link=%E0secret", initial: true })).toBe("/");
    expect(arrivedLink.get()).toBe("");
  });

  it("goes on as before with everything else", () => {
    expect(redirectSystemPath({ path: "skysend://auth?code=1", initial: false })).toBeNull();
    expect(redirectSystemPath({ path: "skysend:///", initial: true })).toBe("skysend:///");
    expect(arrivedLink.get()).toBeNull();
  });
});
