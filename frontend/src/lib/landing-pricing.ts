// Fixed public prices for all generation types.
export type LandingPriceCopy = {
  standardClipPrice: string;
  fastClipPrice: string;
  motionGraphicsPrice: string;
};

const NIGERIA = "NG";

export function landingPriceCopy(country?: string | null): LandingPriceCopy {
  if (!country || country.toUpperCase() === NIGERIA) {
    return {
      standardClipPrice: "₦100",
      fastClipPrice: "₦200",
      motionGraphicsPrice: "₦500",
    };
  }
  return {
    standardClipPrice: "$0.07",
    fastClipPrice: "$0.13",
    motionGraphicsPrice: "$0.33",
  };
}
