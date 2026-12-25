"use client";

import { BackgroundSounds } from "./background-sounds";

export function BackgroundSoundsView() {
  return (
    <>
      <div className="library-heading">
        <div>
          <span className="eyebrow">YOUR SOUND COLLECTION</span>
          <h1>Background sounds.</h1>
          <p>
            A little atmosphere. A familiar melody. Sounds to make each
            moment yours.
          </p>
        </div>
      </div>
      <BackgroundSounds />
    </>
  );
}
