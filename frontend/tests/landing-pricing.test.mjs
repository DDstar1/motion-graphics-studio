import test from "node:test";
import assert from "node:assert/strict";
import { landingPriceCopy } from "../src/lib/landing-pricing.ts";

test("Nigeria and unknown locations use naira on the landing page", () => {
  assert.deepEqual(landingPriceCopy("NG"), {
    standardClipPrice: "₦100", fastClipPrice: "₦200", motionGraphicsPrice: "₦500",
  });
  assert.equal(landingPriceCopy(null).standardClipPrice, "₦100");
});

test("non-Nigerian visitors receive USD landing prices", () => {
  assert.deepEqual(landingPriceCopy("US"), {
    standardClipPrice: "$0.07", fastClipPrice: "$0.13", motionGraphicsPrice: "$0.33",
  });
});
