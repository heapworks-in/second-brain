import { describe, it, expect } from "vitest";
import { clock } from "./use-dictation";
import { ordinal } from "../debrief-screen";

describe("clock", () => {
  it("reads as a length rather than a count of seconds", () => {
    expect([0, 9, 60, 95, 600].map(clock)).toEqual(["0:00", "0:09", "1:00", "1:35", "10:00"]);
  });
});

describe("ordinal", () => {
  it("counts the way a person would say it", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111].map(ordinal)).toEqual([
      "1st",
      "2nd",
      "3rd",
      "4th",
      "11th",
      "12th",
      "13th",
      "21st",
      "22nd",
      "101st",
      "111th",
    ]);
  });
});
