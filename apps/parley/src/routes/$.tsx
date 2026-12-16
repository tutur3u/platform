import { createFileRoute } from '@tanstack/react-router';
import { bridgePageRoute } from '../start-bridge/page-route';

export const Route = createFileRoute('/$')(bridgePageRoute());
