import React from "react";
import { Composition } from "remotion";
import { WallVs } from "./WallVs";

export const Root: React.FC = () => {
  return (
    <Composition
      id="Main"
      component={WallVs}
      durationInFrames={2520}
      fps={60}
      width={1080}
      height={1920}
    />
  );
};
