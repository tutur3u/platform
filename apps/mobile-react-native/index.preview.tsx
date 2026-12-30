import { registerRootComponent } from 'expo';
import React from 'react';
import { PreviewApp } from './src/preview/PreviewApp';
import { buildSampleScreens } from './src/preview/sampleScreens';

// Release checks look for this text to keep the sample screens out of an app
// that signs in.
console.log('TUTURUUU_SAMPLE_PREVIEW_V1');

registerRootComponent(() => <PreviewApp buildScreens={buildSampleScreens} />);
