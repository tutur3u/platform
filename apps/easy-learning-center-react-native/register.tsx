import { Montserrat_700Bold } from '@expo-google-fonts/montserrat/700Bold';
import { Montserrat_800ExtraBold } from '@expo-google-fonts/montserrat/800ExtraBold';
import { Nunito_400Regular } from '@expo-google-fonts/nunito/400Regular';
import { Nunito_700Bold } from '@expo-google-fonts/nunito/700Bold';
import { registerRootComponent } from 'expo';
import { useFonts } from 'expo-font';
import { useLocales } from 'expo-localization';
import { resolveLanguage } from './src/l10n/strings';
import type { AppServices } from './src/ui/app';
import { App } from './src/ui/app';

export function register(services: AppServices) {
  function Root() {
    const [loaded, failed] = useFonts({
      Montserrat_700Bold,
      Montserrat_800ExtraBold,
      Nunito_400Regular,
      Nunito_700Bold,
    });
    const deviceLanguage = resolveLanguage(useLocales());
    // The files ship with the app, so this lasts a frame or two. If they cannot
    // be read, the system font takes their place.
    if (!loaded && !failed) return null;
    return <App services={services} deviceLanguage={deviceLanguage} />;
  }

  registerRootComponent(Root);
}
