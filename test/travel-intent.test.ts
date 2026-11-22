import { describe, expect, it } from "vitest";
import { meansHere, travelRequest } from "../src/app/travel-intent";

describe("travel requests", () => {
  it.each([
    ["take me to Zermatt", "Zermatt"], ["Take me to the Moon!", "Moon"], ["can you fly me to Mars?", "Mars"],
    ["I want to go to Tokyo", "Tokyo"], ["I'd like to visit the Matterhorn", "Matterhorn"], ["let's go to Paris", "Paris"],
    ["please bring me to Innsbruck please", "Innsbruck"], ["travel to Mount Everest", "Mount Everest"], ["land on Jupiter", "Jupiter"],
    ["okay, send me to Reykjavík now", "Reykjavík"], ["could you please take us to New York City?", "New York City"], ["Take me there", "there"],
  ])("%s → %s", (q, d) => expect(travelRequest(q)).toBe(d));
  it.each(["What can I see tonight?", "How far away is it?", "When does the Moon rise?", "Is it visible from Paris?"])("%s is not one", (q) => expect(travelRequest(q)).toBeNull());
  it("knows 'there' means the thing at hand", () => { expect(meansHere("there")).toBe(true); expect(meansHere("Zermatt")).toBe(false); });
});
