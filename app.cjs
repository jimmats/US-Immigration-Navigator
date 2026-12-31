// Startup file for cPanel (Passenger), which cannot load server.mjs directly.
import('./server.mjs')
  .then(app => app.start())
  .catch(error => { console.error(error); process.exit(1); });
