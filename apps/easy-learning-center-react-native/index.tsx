import { registerRootComponent } from 'expo';
import { useLocales } from 'expo-localization';
import { resolveLanguage } from './src/l10n/strings';
import { createServices } from './src/services';
import { App } from './src/ui/app';

const services = createServices();

function Root() {
  return (
    <App services={services} deviceLanguage={resolveLanguage(useLocales())} />
  );
}

registerRootComponent(Root);
