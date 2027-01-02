import { onlyContract } from '@matcha/testkit';
import { testHost } from './setup.ts';

onlyContract('Chromium', testHost);
