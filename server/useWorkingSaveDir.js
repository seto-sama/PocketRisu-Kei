import path from 'node:path';
import { setSaveDir } from './saveDir.js';

setSaveDir(path.join(process.cwd(), 'save'));
