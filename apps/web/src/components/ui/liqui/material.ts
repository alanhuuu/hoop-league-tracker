import { defaultGlassTheme, type LiquiGlassProps } from "@liqui-design/glass";

// Keep the optics shared while the grey palette remains in globals.css.
export const courtsideGlassTheme = {
  glass: {
    ...defaultGlassTheme,
    frost: 0.64,
    saturation: 1,
    dispersion: 0,
    specular: 0.78,
    edgeShade: 0.18,
    lightAngle: -18,
    refractionScale: 0.6,
  },
};

export const controlGlass = {
  radius: 8,
  corner: "round",
  blur: 1,
  refraction: 35,
  bezel: 9,
} satisfies Partial<LiquiGlassProps>;
