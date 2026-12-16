import { enableCompileCache } from 'node:module';

// Static imports would load the server graph before the cache is enabled.
enableCompileCache();
void import('./app.js');
