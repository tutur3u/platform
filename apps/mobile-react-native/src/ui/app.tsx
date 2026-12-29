import React from 'react';
import { ConnectedApp } from '../connected/ConnectedApp';
import { createServices } from '../services';

const services = createServices();

export function App() {
  return <ConnectedApp services={services} />;
}
