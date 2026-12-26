import { PreviewApp } from '../preview/PreviewApp';
import { buildSampleScreens } from '../preview/sampleScreens';

/** The test app lists its screens until sign-in and data are connected. */
export function App() {
  return <PreviewApp buildScreens={buildSampleScreens} />;
}
