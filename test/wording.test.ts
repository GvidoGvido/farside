import { describe, expect, it } from "vitest";
import { appWording, appLine, setInputMode } from "../src/universe/wording";
import { LINES } from "../src/universe/guide";

describe("app wording for Parallax's headset text", () => {
  it("on a laptop", () => {
    setInputMode("mouse");
    expect(appWording("Pinch to open it")).toBe("Click to open it");
    expect(appWording("Pinch, and drag, to spin it around. A quick pinch closes it.")).toBe("Drag, to spin it around. A click closes it.");
    expect(appWording("Fast travel · pinch and hold on any beacon to glide there.")).toBe("Fast travel · click and hold on any beacon to glide there.");
    expect(appWording("pinch and drag sideways to travel in time")).toBe("drag sideways to travel in time");
    expect(appWording("Look at anything, and it locks on. Pinch to open it. Pinch and drag to spin it. Glance down for your tools."))
      .toBe("Look at anything, and it locks on. Click to open it. Drag to spin it. Your tools are at the bottom.");
  });
  it("on a phone", () => {
    setInputMode("touch");
    expect(appWording("THUMB AND INDEX FINGER, ANYWHERE")).toBe("TAP ANYWHERE");
    expect(appWording("hold the pinch to skip")).toBe("press and hold to skip");
  });
  it("leaves headset text alone in XR", () => {
    setInputMode("xr");
    expect(appWording("Pinch to open it")).toBe("Pinch to open it");
  });
});

describe("narration in the app", () => {
  const has = (id: string) => ["line:tut-1-phone", "line:tut-2-phone"].includes(id);
  it("uses the phone version of a line when there is one", () => { setInputMode("touch"); expect(appLine("line:tut-1", LINES, has)).toBe("line:tut-1-phone"); });
  it("skips lines that only make sense with hands in a headset", () => {
    setInputMode("mouse");
    expect(appLine("line:palm", LINES, has)).toBeNull();
  });
  it("speaks the help and deep-time lines, now written for mouse and touch", () => {
    setInputMode("mouse");
    expect(appLine("line:help", LINES, has)).toBe("line:help");
    expect(appLine("line:epoch", LINES, has)).toBe("line:epoch");
    expect(LINES.help).not.toMatch(/pinch|glance|lean/i);
  });
  it("keeps lines that fit an app", () => { setInputMode("mouse"); expect(appLine("line:welcome", LINES, has)).toBe("line:welcome"); expect(appLine("line:cmb", LINES, has)).toBe("line:cmb"); });
});
