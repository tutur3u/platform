import { registerRootComponent } from 'expo';
import { createServices } from './src/services';
import { App } from './src/ui/app';

const services = createServices();

registerRootComponent(() => <App services={services} />);
