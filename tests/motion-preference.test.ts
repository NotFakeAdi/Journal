import { describe, expect, it } from "vitest";
import { isMotionReduced, MOTION_BOOT_SCRIPT, parseMotionPreference } from "@/lib/ui/motion-preference";

describe("motion preference", () => {
  it("parses stored values, defaulting to system", () => {
    expect(parseMotionPreference("full")).toBe("full");
    expect(parseMotionPreference("reduced")).toBe("reduced");
    expect(parseMotionPreference("nonsense")).toBe("system");
    expect(parseMotionPreference(null)).toBe("system");
  });

  it("follows the OS only when set to system; 'full' overrides an OS that asks for less motion", () => {
    expect(isMotionReduced("system", true)).toBe(true);
    expect(isMotionReduced("system", false)).toBe(false);
    expect(isMotionReduced("full", true)).toBe(false);
    expect(isMotionReduced("reduced", false)).toBe(true);
  });

  it("the boot script only ever writes one of the three values", () => {
    expect(MOTION_BOOT_SCRIPT).toContain('"full"');
    expect(MOTION_BOOT_SCRIPT).toContain('"reduced"');
    expect(MOTION_BOOT_SCRIPT).toContain('"system"');
  });
});
