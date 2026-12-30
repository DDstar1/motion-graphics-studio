import React from 'react';
import {Composition} from 'remotion';
import {Ad, AdProps} from './Ad';

export const Root: React.FC = () => (
  <Composition
    id="Motion"
    component={Ad}
    width={1080}
    height={1920}
    fps={30}
    durationInFrames={810}
    defaultProps={{words: [], scenes: [], narrationFile: 'assets/narration.m4a', references: [], durationInFrames: 810} as AdProps}
    calculateMetadata={({props}) => ({
      durationInFrames: typeof props.durationInFrames === 'number' && props.durationInFrames > 0 ? Math.round(props.durationInFrames) : 810,
    })}
  />
);
